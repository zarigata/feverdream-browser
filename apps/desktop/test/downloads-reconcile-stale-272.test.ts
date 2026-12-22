import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// downloads-manager imports electron (Session types + shell); stub for headless.
vi.mock('electron', () => ({ shell: { openPath: vi.fn().mockResolvedValue(''), showItemInFolder: vi.fn() } }));

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { DownloadsRepo } from '../src/main/downloads';
import { DownloadManager } from '../src/main/downloads-manager';

let db: Db;
const row = (id: string, state: string) => ({
  id, url: `https://x.test/${id}`, filename: `${id}.bin`, savePath: `/tmp/${id}.bin`,
  totalBytes: 100, receivedBytes: 40, state, paused: state === 'paused', startTime: 1000,
});

function setup() {
  db = new Db(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dl272-')), 't.db'));
  const downloads = new DownloadsRepo({ db } as any);
  const ctx: any = { db, downloads, settings: { get: () => ({ downloadDir: '', openDownloadsAutomatically: false }) }, windows: { broadcast: vi.fn() }, tabs: { list: () => [] } };
  return { downloads, mgr: new DownloadManager(ctx) };
}

beforeEach(() => {});
afterEach(() => db.close());

describe('DownloadManager.reconcileStale 272', () => {
  it('stale progressing/paused become interrupted (paused=false, endTime set); terminal rows untouched', () => {
    const { downloads, mgr } = setup();
    for (const [id, state] of [['a', 'progressing'], ['b', 'paused'], ['c', 'completed'], ['d', 'cancelled'], ['e', 'interrupted']] as const) {
      downloads.upsert(row(id, state));
    }
    mgr.reconcileStale();
    expect(downloads.get('a')).toMatchObject({ state: 'interrupted', paused: false });
    expect(downloads.get('a')?.endTime).toBeTypeOf('number');
    expect(downloads.get('b')).toMatchObject({ state: 'interrupted', paused: false });
    expect(downloads.get('c')?.state).toBe('completed');
    expect(downloads.get('d')?.state).toBe('cancelled');
    expect(downloads.get('e')?.state).toBe('interrupted');
  });

  it('idempotent: second reconcileStale changes nothing', () => {
    const { downloads, mgr } = setup();
    downloads.upsert(row('a', 'progressing'));
    mgr.reconcileStale();
    const before = JSON.stringify(downloads.get('a'));
    mgr.reconcileStale();
    expect(JSON.stringify(downloads.get('a'))).toBe(before);
  });

  it('persists across restart: fresh Db + repo sees reconciled state', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dl272r-'));
    const file = path.join(dir, 't.db');
    const db1 = new Db(file);
    const dl1 = new DownloadsRepo({ db: db1 } as any);
    dl1.upsert(row('x', 'paused'));
    const ctx1: any = { downloads: dl1, windows: { broadcast: vi.fn() } };
    new DownloadManager(ctx1).reconcileStale();
    db1.close();
    const db2 = new Db(file);
    const dl2 = new DownloadsRepo({ db: db2 } as any);
    expect(dl2.get('x')?.state).toBe('interrupted');
    db2.close();
  });
});
