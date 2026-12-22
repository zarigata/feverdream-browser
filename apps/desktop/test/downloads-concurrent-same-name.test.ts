import { describe, it, expect, vi, afterEach } from 'vitest';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

vi.mock('electron', () => ({ shell: { openPath: vi.fn(async () => ''), showItemInFolder: vi.fn() } }));
vi.mock('../src/main/logger', () => ({ log: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));

import { DownloadManager } from '../src/main/downloads-manager';
import type { AppContext } from '../src/main/contracts';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

class FakeItem extends EventEmitter {
  savePath = '';
  constructor(private readonly name: string) { super(); }
  getURL() { return `https://example.com/${Math.random()}`; }
  getFilename() { return this.name; }
  getTotalBytes() { return 10; }
  getReceivedBytes() { return 0; }
  getMimeType() { return 'application/pdf'; }
  setSavePath(p: string) { this.savePath = p; }
  isPaused() { return false; }
}

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dlc-'));
  dirs.push(dir);
  const ctx = {
    downloads: { upsert() {}, list: () => [], get: () => null, remove() {} },
    settings: { get: () => ({ downloadDir: dir, openDownloadsAutomatically: false }) },
    tabs: { list: () => [], getTabWebContents: () => null, get: () => null },
    windows: { broadcast() {} },
  } as unknown as AppContext;
  let onWill: ((e: unknown, item: FakeItem, wc: unknown) => void) | null = null;
  new DownloadManager(ctx).attach({ on: (_: string, fn: typeof onWill) => { onWill = fn; } } as never);
  const start = (name: string) => { const it = new FakeItem(name); onWill!({}, it, { id: 1 }); return it; };
  return { dir, start };
}

describe('concurrent downloads with the same filename (file not on disk until done)', () => {
  it('three in-flight report.pdf downloads get three distinct paths: report.pdf, (1), (2)', () => {
    const { dir, start } = setup();
    const paths = [start('report.pdf'), start('report.pdf'), start('report.pdf')].map((i) => i.savePath);
    expect(paths).toEqual(['report.pdf', 'report (1).pdf', 'report (2).pdf'].map((n) => path.join(dir, n)));
  });

  it('a finished download frees its reservation; an existing file still blocks the name', () => {
    const { dir, start } = setup();
    fs.writeFileSync(path.join(dir, 'a.zip'), 'x');
    const first = start('a.zip');
    expect(first.savePath).toBe(path.join(dir, 'a (1).zip'));
    first.emit('done', {}, 'cancelled');
    expect(start('a.zip').savePath).toBe(path.join(dir, 'a (1).zip'));
    expect(start('a.zip').savePath).toBe(path.join(dir, 'a (2).zip'));
  });
});
