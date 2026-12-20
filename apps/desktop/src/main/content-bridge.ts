// Bridges IPC sent by the content preload (web tabs) to main-process services:
//   - synchronous document-start cosmetics / autofill requests (sendSync)
//   - media state reports + password capture events
// Also maintains a decrypted autofill suggestion cache keyed by domain.
import { ipcMain } from 'electron';
import { IPC } from '../shared/ipc';
import type { MediaInfo } from '../shared/types';
import { domainOf } from '../shared/url';
import type { AppContext } from './contracts';
import type { WindowManager } from './windows';
import { log } from './logger';

interface Suggestion {
  username: string;
  password: string;
}

export class AutofillCache {
  private readonly byDomain = new Map<string, Suggestion[]>();
  private refreshTimer: NodeJS.Timeout | null = null;
  private readonly ctx: AppContext;

  constructor(ctx: AppContext) {
    this.ctx = ctx;
    ctx.bus.on('vault:unlocked', () => this.scheduleRefresh());
    ctx.bus.on('vault:changed', () => this.scheduleRefresh());
    ctx.bus.on('vault:locked', () => {
      this.byDomain.clear();
    });
  }

  scheduleRefresh(): void {
    if (this.refreshTimer) return;
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = null;
      void this.refresh();
    }, 150);
    this.refreshTimer.unref?.();
  }

  async refresh(): Promise<void> {
    try {
      const status = this.ctx.vault.status();
      if (!status.unlocked) {
        this.byDomain.clear();
        return;
      }
      const summaries = this.ctx.vault.status().entryCount > 0 ? this.ctx.vault.entries() : [];
      const next = new Map<string, Suggestion[]>();
      for (const s of summaries) {
        const entry = await this.ctx.vault.getEntry(s.id);
        if (!entry || !entry.url) continue;
        const domain = domainOf(entry.url);
        if (!domain) continue;
        const list = next.get(domain) ?? [];
        list.push({ username: entry.username, password: entry.password });
        next.set(domain, list);
      }
      this.byDomain.clear();
      for (const [k, v] of next) this.byDomain.set(k, v);
    } catch (err) {
      log.debug('autofill cache refresh failed', (err as Error).message);
    }
  }

  suggestionsFor(url: string): Suggestion[] {
    const domain = domainOf(url);
    if (!domain) return [];
    return this.byDomain.get(domain) ?? [];
  }
}

function tabIdForSender(ctx: AppContext, senderId: number): string | null {
  try {
    const tabs = ctx.tabs as unknown as { tabIdForWebContentsId?: (id: number) => string | null };
    return tabs.tabIdForWebContentsId?.(senderId) ?? null;
  } catch {
    return null;
  }
}

export function registerContentBridge(ctx: AppContext, windows: WindowManager, autofill: AutofillCache): void {
  /* --------------------- document-start cosmetics ---------------------- */
  ipcMain.on(IPC.contentCosmeticsSync, (event, payload?: { url?: string; hostname?: string; dynamic?: boolean }) => {
    try {
      const url = payload?.url || '';
      if (!url || !/^https?:\/\//i.test(url)) {
        event.returnValue = { css: '', scriptlets: [], hostname: payload?.hostname ?? '' };
        return;
      }
      const result = ctx.shields.cosmeticsForUrl(url);
      event.returnValue = { css: result.css, scriptlets: result.scriptlets, hostname: result.hostname };
    } catch (err) {
      log.debug('contentCosmeticsSync failed', (err as Error).message);
      event.returnValue = { css: '', scriptlets: [], hostname: payload?.hostname ?? '' };
    }
  });

  /* ------------------------- autofill suggestions ---------------------- */
  ipcMain.on(IPC.contentAutofillSync, (event, payload?: { url?: string }) => {
    try {
      const url = payload?.url || '';
      const suggestions = autofill.suggestionsFor(url);
      event.returnValue = { suggestions, hasVault: suggestions.length > 0 };
    } catch {
      event.returnValue = { suggestions: [], hasVault: false };
    }
  });

  /* -------------------------- password capture ------------------------- */
  ipcMain.on(IPC.contentPasswordCaptured, (event, payload: { origin: string; username: string; password: string; title: string; action: 'save' | 'update' }) => {
    try {
      const tabId = tabIdForSender(ctx, event.sender.id);
      const tab = tabId ? ctx.tabs.get(tabId) : null;
      const windowId = tab?.windowId ?? ctx.windows.getActiveWindowId();
      if (!windowId || !payload || !payload.password) return;
      if (!/^https?:/i.test(payload.origin || '')) return;
      windows.broadcast(
        IPC.uiCommand,
        {
          cmd: 'password-captured',
          data: {
            tabId,
            origin: payload.origin,
            username: payload.username ?? '',
            password: payload.password,
            title: payload.title || payload.origin,
          },
        },
        { windowId },
      );
    } catch (err) {
      log.debug('password capture forward failed', (err as Error).message);
    }
  });

  /* ------------------------------ media state -------------------------- */
  ipcMain.on(IPC.contentReportMedia, (event, info: MediaInfo | null) => {
    try {
      const tabId = tabIdForSender(ctx, event.sender.id);
      if (!tabId) return;
      if (!info) {
        ctx.media.removeTab(tabId);
        return;
      }
      const site = (info.site || '').toLowerCase();
      const muted = site ? ctx.media.sitePrefs()[site]?.muted ?? false : false;
      ctx.media.update(tabId, { ...info, tabId, muted: info.muted || muted });
    } catch (err) {
      log.debug('contentReportMedia failed', (err as Error).message);
    }
  });
}
