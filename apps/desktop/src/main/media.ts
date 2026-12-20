// Media Hub service: tracks per-tab media state reported by the content
// preload, forwards playback commands back to the page and persists per-site
// mute preferences in SQLite.
import { IPC } from '../shared/ipc';
import type { MediaCommandPayload } from '../shared/ipc';
import type { MediaInfo } from '../shared/types';
import type { AppContext, MediaServiceContract } from './contracts';

export interface MediaServiceOptions {
  onChanged?: (items: MediaInfo[]) => void;
}

const EMIT_DEBOUNCE_MS = 100;

function emptyInfo(tabId: string): MediaInfo {
  return {
    tabId,
    title: '',
    artist: null,
    album: null,
    artwork: null,
    playing: false,
    currentTime: 0,
    duration: 0,
    volume: 1,
    muted: false,
    url: '',
    site: '',
    isVideo: false,
    hasNext: false,
    hasPrev: false,
  };
}

function normalizeSite(site: string): string {
  return String(site || '').trim().toLowerCase();
}

export class MediaService implements MediaServiceContract {
  private readonly ctx: AppContext;
  private readonly onChanged?: (items: MediaInfo[]) => void;
  private readonly items = new Map<string, MediaInfo>();
  private emitTimer: NodeJS.Timeout | null = null;

  constructor(ctx: AppContext, opts: MediaServiceOptions = {}) {
    this.ctx = ctx;
    this.onChanged = opts.onChanged;
  }

  init(): void {
    /* nothing to schedule; state arrives from the content preload */
  }

  private scheduleEmit(): void {
    if (this.emitTimer) return;
    this.emitTimer = setTimeout(() => {
      this.emitTimer = null;
      this.emitNow();
    }, EMIT_DEBOUNCE_MS);
    this.emitTimer.unref?.();
  }

  private emitNow(): void {
    const items = this.list();
    try {
      this.onChanged?.(items);
    } catch {
      /* ignore */
    }
    try {
      this.ctx.bus?.emit?.('media:changed', { tabId: '' });
    } catch {
      /* ignore */
    }
  }

  /** Flush any pending change notification immediately. */
  flush(): void {
    if (this.emitTimer) {
      clearTimeout(this.emitTimer);
      this.emitTimer = null;
    }
    this.emitNow();
  }

  list(): MediaInfo[] {
    const arr = [...this.items.values()].map((m) => ({ ...m }));
    arr.sort((a, b) => {
      if (a.playing !== b.playing) return a.playing ? -1 : 1;
      return (a.title || a.site || '').toLowerCase().localeCompare((b.title || b.site || '').toLowerCase());
    });
    return arr;
  }

  update(tabId: string, info: Partial<MediaInfo>): void {
    if (!tabId) return;
    const current = this.items.get(tabId) ?? emptyInfo(tabId);
    // Site-level mute preference applies to newly reported media.
    const site = info.site ?? current.site;
    const prefMuted = site ? this.getSiteMuted(site) : null;
    const next: MediaInfo = {
      ...current,
      ...info,
      tabId,
      muted: info.muted ?? current.muted,
    };
    if (prefMuted === true && info.muted === undefined) next.muted = true;
    if (site) next.site = site;
    if (prefMuted === true && site) {
      // Ensure a muted site stays muted even if the page reports muted=false.
      next.muted = true;
      const tab = this.ctx.tabs?.get?.(tabId);
      if (tab && !tab.isMuted) {
        try {
          void this.ctx.tabs.setMuted(tabId, true);
        } catch {
          /* ignore */
        }
      }
    }
    this.items.set(tabId, next);
    this.scheduleEmit();
  }

  removeTab(tabId: string): void {
    if (!this.items.delete(tabId)) return;
    this.scheduleEmit();
  }

  /** Alias used by the tab manager when a tab closes. */
  onTabClosed(tabId: string): void {
    this.removeTab(tabId);
  }

  command(tabId: string, payload: MediaCommandPayload): void {
    const info = this.items.get(tabId);
    const wc = this.ctx.tabs?.getTabWebContents?.(tabId) ?? null;
    if (wc) {
      try {
        wc.send(IPC.contentMediaCommand, { command: payload.command, value: payload.value });
      } catch {
        /* ignore send failure */
      }
    }
    if (!info) return;
    let changed = false;
    switch (payload.command) {
      case 'play':
        if (!info.playing) {
          info.playing = true;
          changed = true;
        }
        break;
      case 'pause':
        if (info.playing) {
          info.playing = false;
          changed = true;
        }
        break;
      case 'toggle':
        info.playing = !info.playing;
        changed = true;
        break;
      case 'mute':
        info.muted = !info.muted;
        changed = true;
        break;
      case 'volume':
        if (typeof payload.value === 'number' && Number.isFinite(payload.value)) {
          info.volume = Math.max(0, Math.min(1, payload.value));
          changed = true;
        }
        break;
      case 'seek':
        if (typeof payload.value === 'number' && Number.isFinite(payload.value)) {
          info.currentTime = Math.max(0, Math.min(info.duration || Number.MAX_SAFE_INTEGER, payload.value));
          changed = true;
        }
        break;
      default:
        break;
    }
    if (changed) this.scheduleEmit();
  }

  /* ------------------------------------------------------------------ */
  /* Site mute preferences                                               */
  /* ------------------------------------------------------------------ */

  getSiteMuted(site: string): boolean | null {
    const key = normalizeSite(site);
    if (!key) return null;
    try {
      const row = this.ctx.db.get<{ muted: number }>('SELECT muted FROM media_site_prefs WHERE site = ?', key);
      if (!row) return null;
      return !!row.muted;
    } catch {
      return null;
    }
  }

  setSiteMuted(site: string, muted: boolean): void {
    const key = normalizeSite(site);
    if (!key) return;
    try {
      this.ctx.db.run(
        `INSERT INTO media_site_prefs (site, muted) VALUES (?, ?)
         ON CONFLICT(site) DO UPDATE SET muted = excluded.muted`,
        key,
        muted ? 1 : 0,
      );
    } catch {
      /* ignore persistence failure */
    }
    for (const [tabId, info] of this.items) {
      if (normalizeSite(info.site) !== key) continue;
      info.muted = muted;
      try {
        const tab = this.ctx.tabs?.get?.(tabId);
        if (tab && tab.isMuted !== muted) {
          void Promise.resolve(this.ctx.tabs.setMuted(tabId, muted)).catch(() => undefined);
        }
      } catch {
        /* ignore */
      }
    }
    // Also mute any open tabs on that site that haven't reported media yet.
    try {
      for (const tab of this.ctx.tabs?.list?.() ?? []) {
        let host = '';
        try {
          host = new URL(tab.url).hostname.toLowerCase();
        } catch {
          host = '';
        }
        if (host !== key) continue;
        if (tab.isMuted !== muted) {
          void Promise.resolve(this.ctx.tabs.setMuted(tab.id, muted)).catch(() => undefined);
        }
      }
    } catch {
      /* ignore */
    }
    this.scheduleEmit();
  }

  sitePrefs(): Record<string, { muted: boolean }> {
    const out: Record<string, { muted: boolean }> = {};
    try {
      const rows = this.ctx.db.all<{ site: string; muted: number }>('SELECT site, muted FROM media_site_prefs');
      for (const row of rows) out[row.site] = { muted: !!row.muted };
    } catch {
      /* ignore */
    }
    return out;
  }
}
