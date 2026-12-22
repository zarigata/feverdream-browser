// Tracks in-progress browser downloads from Electron's will-download event,
// persists them in SQLite and streams updates to the UI.
import type { Session, DownloadItem as ElectronDownloadItem, WebContents } from 'electron';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { shell } from 'electron';
import type { DownloadItem } from '../shared/types';
import type { AppContext } from './contracts';
import { IPC } from '../shared/ipc';
import { ensureDir, uniqueDownloadPath } from './security';
import { defaultDownloadDir } from './paths';
import { log } from './logger';

interface ActiveDownload {
  id: string;
  electronItem: ElectronDownloadItem;
  record: DownloadItem;
  savePath: string;
  lastNotify: number;
  removed?: boolean;
}

export class DownloadManager {
  private readonly ctx: AppContext;
  private readonly active = new Map<string, ActiveDownload>();
  private readonly retrying = new Set<string>();
  private readonly sessions = new WeakSet<Session>();
  private readonly byUrl = new Map<string, string>();

  constructor(ctx: AppContext) {
    this.ctx = ctx;
  }

  attach(ses: Session): void {
    if (this.sessions.has(ses)) return;
    this.sessions.add(ses);
    ses.on('will-download', (_event, item, webContents) => {
      this.onWillDownload(item, webContents);
    });
  }

  private targetDir(): string {
    const settings = this.ctx.settings.get();
    const configured = settings.downloadDir?.trim();
    if (configured) {
      const dir = ensureDir(configured);
      try {
        if (fs.statSync(dir).isDirectory()) return dir;
        log.warn('downloadDir is not a directory, using default', configured);
      } catch {
        log.warn('downloadDir unusable, using default', configured);
      }
    }
    return ensureDir(defaultDownloadDir());
  }

  private onWillDownload(item: ElectronDownloadItem, webContents: WebContents): void {
    const url = item.getURL();
    const filename = item.getFilename() || 'download';
    const dir = this.targetDir();
    const savePath = uniqueDownloadPath(dir, filename, new Set([...this.active.values()].map((a) => a.savePath)));
    const id = randomUUID();
    const record: DownloadItem = {
      id,
      url,
      filename: path.basename(savePath),
      savePath,
      totalBytes: item.getTotalBytes(),
      receivedBytes: item.getReceivedBytes(),
      state: 'progressing',
      paused: false,
      startTime: Date.now(),
      mimeType: item.getMimeType(),
      danger: false,
    };
    this.ctx.downloads.upsert(record);
    this.byUrl.set(url, id);
    item.setSavePath(savePath);

    const active: ActiveDownload = { id, electronItem: item, record, savePath, lastNotify: 0 };
    this.active.set(id, active);

    // Notify the originating window (or all windows) that a download started.
    let windowId: string | undefined;
    try {
      const tabId = this.ctx.tabs.list().find((t) => this.ctx.tabs.getTabWebContents(t.id)?.id === webContents.id)?.id;
      windowId = tabId ? this.ctx.tabs.get(tabId)?.windowId : undefined;
    } catch {
      windowId = undefined;
    }
    this.ctx.windows.broadcast(IPC.tabDownloadRequested, { tabId: '', url, filename: record.filename }, { windowId });
    this.broadcastAll();

    item.on('updated', (_e, state) => {
      // `done` already settled this download; a late tick must not revive it in the UI.
      if (active.removed || this.active.get(id) !== active) return;
      const pausedNow = item.isPaused();
      const newState: DownloadItem['state'] = state === 'interrupted' ? 'interrupted' : pausedNow ? 'paused' : 'progressing';
      // State transitions (pause/resume/interrupt) must never be dropped by the
      // progress throttle: while paused Electron emits no further `updated`
      // events, so a dropped paused tick would leave the row "progressing".
      const changed = active.record.state !== newState || active.record.paused !== pausedNow;
      active.record.receivedBytes = item.getReceivedBytes();
      active.record.totalBytes = item.getTotalBytes() || active.record.totalBytes;
      active.record.paused = pausedNow;
      active.record.state = newState;
      const now = Date.now();
      if (changed || now - active.lastNotify > 120) {
        active.lastNotify = now;
        this.ctx.downloads.upsert(active.record);
        this.ctx.windows.broadcast(IPC.downloadsUpdated, active.record);
      }
    });

    item.once('done', (_e, state) => {
      if (active.removed) {
        this.active.delete(id);
        return;
      }
      active.record.receivedBytes = item.getReceivedBytes();
      active.record.endTime = Date.now();
      active.record.paused = false;
      if (state === 'completed') {
        active.record.state = 'completed';
        active.record.filename = path.basename(savePath);
        active.record.savePath = savePath;
      } else if (state === 'cancelled') {
        active.record.state = 'cancelled';
      } else {
        active.record.state = 'interrupted';
      }
      this.active.delete(id);
      try {
        this.ctx.downloads.upsert(active.record);
      } catch (err) {
        log.warn('failed to persist download', (err as Error).message);
      }
      this.ctx.windows.broadcast(IPC.downloadsUpdated, active.record);
      this.broadcastAll();
      if (state === 'completed' && this.ctx.settings.get().openDownloadsAutomatically) {
        void shell.openPath(savePath).catch(() => undefined);
      }
    });
  }

  private broadcastAll(): void {
    try {
      this.ctx.windows.broadcast(IPC.downloadsChanged, this.ctx.downloads.list());
    } catch {
      /* ignore */
    }
  }

  /* -------------------------- control operations ------------------------- */

  pause(id: string): void {
    const a = this.active.get(id);
    if (!a) return;
    try {
      a.electronItem.pause();
    } catch {
      /* ignore */
    }
    // Persist the paused state immediately: no further `updated` event arrives
    // while the stream is stopped, so the UI would otherwise stay stuck on
    // "Downloading" with the pause button still showing.
    try {
      if (a.electronItem.isPaused()) {
        a.record.receivedBytes = a.electronItem.getReceivedBytes();
        a.record.paused = true;
        a.record.state = 'paused';
        a.lastNotify = Date.now();
        this.ctx.downloads.upsert(a.record);
        this.ctx.windows.broadcast(IPC.downloadsUpdated, a.record);
      }
    } catch {
      /* ignore */
    }
  }

  resume(id: string): void {
    const a = this.active.get(id);
    if (!a) return;
    try {
      if (a.electronItem.canResume()) a.electronItem.resume();
    } catch {
      /* ignore */
    }
    try {
      if (a.record.state === 'paused' && !a.electronItem.isPaused()) {
        a.record.paused = false;
        a.record.state = 'progressing';
        a.lastNotify = Date.now();
        this.ctx.downloads.upsert(a.record);
        this.ctx.windows.broadcast(IPC.downloadsUpdated, a.record);
      }
    } catch {
      /* ignore */
    }
  }

  cancel(id: string): void {
    const a = this.active.get(id);
    if (!a) return;
    try {
      a.electronItem.cancel();
    } catch {
      /* ignore */
    }
  }

  /** Normalize rows left in an active state by a previous session. Nothing is
   *  streaming yet at startup, so `progressing`/`paused` rows are stale and
   *  their pause/resume/cancel controls would be dead until reconciled. */
  reconcileStale(): void {
    try {
      for (const row of this.ctx.downloads.list()) {
        if (row.state === 'progressing' || row.state === 'paused') {
          this.ctx.downloads.upsert({
            ...row,
            state: 'interrupted',
            paused: false,
            endTime: row.endTime ?? Date.now(),
          });
        }
      }
    } catch (err) {
      log.warn('failed to reconcile stale downloads', (err as Error).message);
    }
  }

  /** A retry starts a new download (will-download routes it back here) that replaces the
   *  old row. Guarded synchronously: a double click must not start two downloads. */
  async retry(id: string): Promise<void> {
    const existing = this.ctx.downloads.get(id);
    if (!existing || existing.state === 'progressing' || existing.state === 'paused' || this.retrying.has(id)) return;
    this.retrying.add(id);
    try {
      const { session } = await import('electron');
      session.fromPartition('persist:feverdream').downloadURL(existing.url);
      this.ctx.downloads.remove(id);
      this.broadcastAll();
    } catch (err) {
      log.warn('retry failed', (err as Error).message);
    } finally {
      this.retrying.delete(id);
    }
  }

  open(id: string): void {
    const item = this.ctx.downloads.get(id);
    if (!item) return;
    void shell.openPath(item.savePath).catch(() => undefined);
  }

  show(id: string): void {
    const item = this.ctx.downloads.get(id);
    if (item) shell.showItemInFolder(item.savePath);
  }

  remove(id: string): void {
    // Electron reports the cancel through a later `done`; it must not re-insert the row.
    const a = this.active.get(id);
    if (a) a.removed = true;
    this.cancel(id);
    this.ctx.downloads.remove(id);
    this.broadcastAll();
  }

  /** UI "Clear completed": finished rows only; in-flight downloads stay live. */
  clear(): void {
    this.ctx.downloads.clear(true);
    this.broadcastAll();
  }
}
