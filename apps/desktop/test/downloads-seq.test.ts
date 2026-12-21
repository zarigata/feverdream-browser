import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { DownloadManager } from '../src/main/downloads-manager';
import { DownloadsRepo } from '../src/main/downloads';
import { SettingsServiceImpl } from '../src/main/settings';

interface FakeItem {
  url: string;
  paused: boolean;
  received: number;
  handlers: Record<string, Function[]>;
  on(e: string, cb: Function): void;
  once(e: string, cb: Function): void;
  getURL(): string;
  getFilename(): string;
  getTotalBytes(): number;
  getReceivedBytes(): number;
  getMimeType(): string;
  setSavePath(p: string): void;
  isPaused(): boolean;
  canResume(): boolean;
  pause(): void;
  resume(): void;
  cancel(): void;
  emit(e: string, ...args: unknown[]): void;
}

function makeItem(url: string): FakeItem {
  const handlers: Record<string, Function[]> = {};
  const item: FakeItem = {
    url,
    paused: false,
    received: 0,
    handlers,
    on(e, cb) { (handlers[e] ??= []).push(cb); },
    once(e, cb) { (handlers[e] ??= []).push(cb); },
    getURL: () => url,
    getFilename: () => 'file.bin',
    getTotalBytes: () => 100,
    getReceivedBytes: () => item.received,
    getMimeType: () => 'application/octet-stream',
    setSavePath: () => {},
    isPaused: () => item.paused,
    canResume: () => item.paused,
    pause() { item.paused = true; },
    resume() { item.paused = false; },
    cancel() { item.paused = false; },
    emit(e, ...args) { (handlers[e] ?? []).forEach((cb) => cb({}, ...args)); },
  };
  return item;
}

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dlseq-'));
  const db = new Db(path.join(dir, 'test.db'));
  const settings = new SettingsServiceImpl(path.join(dir, 'settings.json'));
  settings.set({ downloadDir: path.join(dir, 'dl') });
  const repo = new DownloadsRepo({ db, bus: { emit() {}, on() {} } } as unknown as ConstructorParameters<typeof DownloadsRepo>[0]);
  const ctx = { db, settings, downloads: repo, windows: { broadcast() {} } } as unknown as ConstructorParameters<typeof DownloadManager>[0];
  const mgr = new DownloadManager(ctx);
  const sessionHandlers: Record<string, Function[]> = {};
  const session = {
    on(e: string, cb: Function) { (sessionHandlers[e] ??= []).push(cb); },
    emit(e: string, ...args: unknown[]) { (sessionHandlers[e] ?? []).forEach((cb) => cb({}, ...args)); },
  } as unknown as Parameters<typeof mgr.attach>[0];
  mgr.attach(session);
  const start = () => {
    const item = makeItem('https://example.com/file.bin');
    (session as any).emit('will-download', item, {});
    return item;
  };
  const latest = () => repo.list()[0];
  return { db, mgr, start, latest, item: null as FakeItem | null };
}

describe('DownloadManager sequences', () => {
  it('pause → pause → resume → resume → cancel: state ends cancelled, persisted', () => {
    const { mgr, start, latest } = setup();
    const item = start();
    const id = latest().id;
    mgr.pause(id); expect(latest().state).toBe('paused');
    mgr.pause(id); expect(latest().state).toBe('paused');
    mgr.resume(id); expect(latest().state).toBe('progressing');
    mgr.resume(id); expect(latest().state).toBe('progressing');
    mgr.cancel(id);
    item.emit('done', 'cancelled');
    expect(latest().state).toBe('cancelled');
    expect(latest().paused).toBe(false);
  });
  it('unknown id pause/resume/cancel are no-ops', () => {
    const { mgr } = setup();
    expect(() => { mgr.pause('nope'); mgr.resume('nope'); mgr.cancel('nope'); }).not.toThrow();
  });
});
