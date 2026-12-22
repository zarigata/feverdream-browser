import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { Db } from '../src/main/db';
import { SettingsServiceImpl } from '../src/main/settings';
import { DownloadsRepo } from '../src/main/downloads';
import { DownloadManager } from '../src/main/downloads-manager';
import { EventBus } from '../src/main/events';
import type { AppContext } from '../src/main/contracts';

const dirs: string[] = [];
let db: Db | undefined;

class FakeItem extends EventEmitter {
  paused = false;
  received = 0;
  total = 1000;
  url = 'https://example.com/f.zip';
  savePath = '';
  getURL() { return this.url; }
  getFilename() { return 'f.zip'; }
  getTotalBytes() { return this.total; }
  getReceivedBytes() { return this.received; }
  isPaused() { return this.paused; }
  getMimeType() { return 'application/zip'; }
  setSavePath(p: string) { this.savePath = p; }
  setState() {}
  getState() { return this.paused ? 'paused' : 'progressing'; }
  cancel() {}
  pause() { this.paused = true; }
  resume() { this.paused = false; }
}

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dlt-'));
  dirs.push(dir);
  db = new Db(path.join(dir, 'test.db'));
  const downloads = new DownloadsRepo({ db } as unknown as AppContext);
  const settings = new SettingsServiceImpl(path.join(dir, 'settings.json'));
  settings.set({ downloadDir: dir }); // keep targetDir() off Electron's app.getPath
  const ctx = {
    db,
    downloads,
    settings,
    windows: { broadcast: () => undefined },
    tabs: { list: () => [], get: () => null, getTabWebContents: () => null },
    bus: new EventBus(),
  } as unknown as AppContext;
  const manager = new DownloadManager(ctx);
  const item = new FakeItem();
  const ses = new EventEmitter() as never;
  manager.attach(ses);
  ses.emit('will-download', {}, item, { id: 1 });
  return { ctx, downloads, item, manager };
}

afterEach(() => {
  vi.useRealTimers();
  db?.close();
  db = undefined;
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

describe('download updated throttle: >120ms boundary', () => {
  it('first updated always notifies (lastNotify starts 0)', () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    const { downloads, item } = setup();
    item.received = 10;
    item.emit('updated', {}, 'progressing');
    expect(downloads.list()[0].receivedBytes).toBe(10);
  });

  it('updated at exactly +120ms is suppressed; at +121ms it notifies', () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    const { downloads, item } = setup();
    item.received = 10;
    item.emit('updated', {}, 'progressing'); // notify at t=10000
    vi.setSystemTime(10_120);
    item.received = 20;
    item.emit('updated', {}, 'progressing'); // exactly 120ms: suppressed
    expect(downloads.list()[0].receivedBytes).toBe(10);
    vi.setSystemTime(10_121);
    item.received = 30;
    item.emit('updated', {}, 'progressing'); // 121ms: notifies
    expect(downloads.list()[0].receivedBytes).toBe(30);
  });

  it('state change bypasses the throttle even within 120ms', () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    const { downloads, item } = setup();
    item.received = 10;
    item.emit('updated', {}, 'progressing');
    vi.setSystemTime(10_050);
    item.paused = true;
    item.received = 15;
    item.emit('updated', {}, 'progressing'); // pausedNow differs → notify
    expect(downloads.list()[0].state).toBe('paused');
    expect(downloads.list()[0].receivedBytes).toBe(15);
  });
});
