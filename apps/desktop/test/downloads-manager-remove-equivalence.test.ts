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
import type { AppContext } from '../src/main/contracts';

const dirs: string[] = [];
const dbs: Db[] = [];
afterEach(() => {
  for (const d of dbs.splice(0)) d.close();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

class FakeItem extends EventEmitter {
  received = 0;
  paused = false;
  constructor(private readonly url: string, private readonly name: string) { super(); }
  getURL() { return this.url; }
  getFilename() { return this.name; }
  getTotalBytes() { return 1000; }
  getReceivedBytes() { return this.received; }
  getMimeType() { return 'application/zip'; }
  setSavePath() {}
  isPaused() { return this.paused; }
  canResume() { return true; }
  pause() { this.paused = true; }
  resume() { this.paused = false; }
  /** Electron reports cancellation through a later `done` event. */
  cancel() { queueMicrotask(() => this.emit('done', {}, 'cancelled')); }
}

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dlm-'));
  dirs.push(dir);
  const db = new Db(path.join(dir, 't.db'));
  dbs.push(db);
  const ctx = { db } as unknown as AppContext;
  const downloads = new DownloadsRepo(ctx);
  const changed: string[][] = [];
  Object.assign(ctx, {
    downloads,
    settings: { get: () => ({ downloadDir: dir, openDownloadsAutomatically: false }) },
    tabs: { list: () => [], getTabWebContents: () => null, get: () => null },
    windows: { broadcast: (ch: string, payload: unknown) => { if (ch === 'downloads:changed' || Array.isArray(payload)) changed.push((payload as { id: string }[]).map((r) => r.id)); } },
  });
  let onWill: ((e: unknown, item: FakeItem, wc: unknown) => void) | null = null;
  const ses = { on: (_ev: string, fn: typeof onWill) => { onWill = fn; } };
  const mgr = new DownloadManager(ctx);
  mgr.attach(ses as never);
  const start = (n: string) => {
    const item = new FakeItem(`https://example.com/${n}.zip`, `${n}.zip`);
    onWill!({}, item, { id: 1 });
    return { item, id: downloads.list().find((r) => r.url === item.getURL())!.id };
  };
  return { mgr, downloads, start, changed };
}

function mulberry32(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('DownloadManager: remove during download == cancel then remove (seed 27)', () => {
  it('a removed in-flight download does not come back when its cancel `done` arrives', async () => {
    const { mgr, downloads, start } = setup();
    const { item, id } = start('a');
    item.received = 300;
    item.emit('updated', {}, 'progressing');
    mgr.remove(id);
    await flush();
    expect(downloads.get(id)).toBeNull();
    expect(downloads.list()).toEqual([]);
  });

  it('seeded mixes of the two equivalent orders end in identical repo state', async () => {
    const rnd = mulberry32(27);
    for (let round = 0; round < 20; round++) {
      const a = setup();
      const b = setup();
      const n = 2 + Math.floor(rnd() * 4);
      const victims: boolean[] = Array.from({ length: n }, () => rnd() < 0.5);
      const runA = victims.map((_, i) => a.start(`f${i}`));
      const runB = victims.map((_, i) => b.start(`f${i}`));
      victims.forEach((v, i) => {
        const bytes = Math.floor(rnd() * 900);
        for (const r of [runA[i], runB[i]]) { r.item.received = bytes; r.item.emit('updated', {}, 'progressing'); }
        if (!v) return;
        a.mgr.remove(runA[i].id);
        b.mgr.cancel(runB[i].id);
      });
      await flush();
      victims.forEach((v, i) => { if (v) b.mgr.remove(runB[i].id); });
      await flush();
      const shape = (s: typeof a) => s.downloads.list().map((r) => `${r.filename}:${r.state}:${r.receivedBytes}`).sort();
      expect(shape(a), `round ${round}`).toEqual(shape(b));
      expect(a.downloads.list().length).toBe(victims.filter((v) => !v).length);
    }
  });
});
