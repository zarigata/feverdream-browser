import { describe, it, expect, vi, afterEach } from 'vitest';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

vi.mock('electron', () => ({ shell: { openPath: vi.fn(async () => ''), showItemInFolder: vi.fn() } }));
vi.mock('../src/main/logger', () => ({ log: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));

import { Db } from '../src/main/db';
import { DownloadsRepo } from '../src/main/downloads';
import { DownloadManager } from '../src/main/downloads-manager';
import { IPC } from '../src/shared/ipc';
import type { AppContext } from '../src/main/contracts';
import type { DownloadItem } from '../src/shared/types';

const cleanup: (() => void)[] = [];
afterEach(() => { for (const f of cleanup.splice(0)) f(); });

class FakeItem extends EventEmitter {
  received = 0; paused = false; resumable = true;
  getURL() { return 'https://example.com/big.iso'; }
  getFilename() { return 'big.iso'; }
  getTotalBytes() { return 1000; }
  getReceivedBytes() { return this.received; }
  getMimeType() { return 'application/octet-stream'; }
  setSavePath() {}
  isPaused() { return this.paused; }
  canResume() { return this.resumable; }
  pause() { this.paused = true; }
  resume() { this.paused = false; }
  cancel() {}
}

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-ooo-'));
  const db = new Db(path.join(dir, 'd.db'));
  cleanup.push(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const ctx = { db } as unknown as AppContext;
  const repo = new DownloadsRepo(ctx);
  const ui: DownloadItem[] = [];
  Object.assign(ctx, {
    downloads: repo,
    settings: { get: () => ({ downloadDir: dir, openDownloadsAutomatically: false }) },
    tabs: { list: () => [], getTabWebContents: () => null, get: () => null },
    windows: { broadcast: (ch: string, p: DownloadItem) => { if (ch === IPC.downloadsUpdated) ui.push({ ...p }); } },
  });
  let onWill: ((e: unknown, item: FakeItem, wc: unknown) => void) | null = null;
  const mgr = new DownloadManager(ctx);
  mgr.attach({ on: (_: string, fn: typeof onWill) => { onWill = fn; } } as never);
  const item = new FakeItem();
  onWill!({}, item, { id: 1 });
  const id = repo.list()[0].id;
  return { mgr, repo, item, id, ui };
}

describe('download event sequences', () => {
  it('pause/resume x5 then complete: final row and last UI message are completed with full bytes', () => {
    const { mgr, repo, item, id, ui } = setup();
    for (let i = 0; i < 5; i++) {
      item.received += 100; item.emit('updated', {}, 'progressing');
      mgr.pause(id); expect(repo.get(id)?.state).toBe('paused');
      mgr.pause(id);
      mgr.resume(id); expect(repo.get(id)?.state).toBe('progressing');
      mgr.resume(id);
    }
    item.received = 1000; item.emit('done', {}, 'completed');
    expect(repo.get(id)).toMatchObject({ state: 'completed', receivedBytes: 1000, paused: false });
    expect(ui.at(-1)).toMatchObject({ state: 'completed', receivedBytes: 1000 });
  });

  it('a late `updated` after `done` does not flip the UI or the row back to progressing', () => {
    const { repo, item, id, ui } = setup();
    item.received = 1000; item.emit('done', {}, 'completed');
    const sent = ui.length;
    item.received = 990; item.emit('updated', {}, 'progressing');
    expect(repo.get(id)).toMatchObject({ state: 'completed', receivedBytes: 1000 });
    expect(ui.slice(sent).filter((m) => m.state !== 'completed')).toEqual([]);
  });

  it('pause on a non-resumable stream, cancel while paused: ends cancelled, resume afterwards is a no-op', () => {
    const { mgr, repo, item, id, ui } = setup();
    item.resumable = false;
    item.received = 300; item.emit('updated', {}, 'progressing');
    mgr.pause(id);
    mgr.resume(id);
    expect(repo.get(id)?.state).toBe('paused');
    item.emit('done', {}, 'cancelled');
    mgr.resume(id);
    mgr.pause(id);
    expect(repo.get(id)).toMatchObject({ state: 'cancelled', paused: false });
    expect(ui.at(-1)?.state).toBe('cancelled');
  });
});
