import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { DownloadsRepo } from '../src/main/downloads';
import type { AppContext } from '../src/main/contracts';
import type { DownloadItem, DownloadState } from '../src/shared/types';

const T0 = 1_700_000_000_000;
const dirs: string[] = [];
const dbs: Db[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});

afterEach(() => {
  vi.useRealTimers();
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

const item = (id: string, state: DownloadState, receivedBytes = 0): DownloadItem => ({
  id, url: `https://ex.example/${id}`, filename: `${id}.bin`, savePath: `/tmp/${id}.bin`,
  totalBytes: 100, receivedBytes, state, paused: state === 'paused',
  startTime: Date.now(), endTime: null, mimeType: '', danger: false,
});

describe('DownloadsRepo restart persistence', () => {
  it('list order (start_time DESC) survives a Db restart', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dlr-'));
    dirs.push(dir);
    const p = path.join(dir, 'test.db');
    const db = new Db(p);
    const repo = new DownloadsRepo({ db } as unknown as AppContext);
    repo.upsert(item('first', 'completed'));
    vi.advanceTimersByTime(1000);
    repo.upsert(item('second', 'progressing', 50));
    vi.advanceTimersByTime(1000);
    repo.upsert(item('third', 'paused', 10));
    db.close();
    dbs.push(db);

    const db2 = new Db(p);
    const repo2 = new DownloadsRepo({ db: db2 } as unknown as AppContext);
    expect(repo2.list().map((d) => d.id)).toEqual(['third', 'second', 'first']);
    expect(repo2.list()[1]!.receivedBytes).toBe(50);
    dbs.push(db2);
  });

  it('terminal->terminal reconcile applies after restart; stale progressing is absorbed', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dlr2-'));
    dirs.push(dir);
    const p = path.join(dir, 'test.db');
    const db = new Db(p);
    const repo = new DownloadsRepo({ db } as unknown as AppContext);
    repo.upsert(item('dl-1', 'completed', 100));
    db.close();
    dbs.push(db);

    const db2 = new Db(p);
    const repo2 = new DownloadsRepo({ db: db2 } as unknown as AppContext);
    repo2.upsert(item('dl-1', 'interrupted', 90)); // terminal->terminal: allowed
    expect(repo2.list()[0]!.state).toBe('interrupted');
    repo2.upsert(item('dl-1', 'progressing', 10)); // stale live event: absorbed
    expect(repo2.list()[0]!.state).toBe('interrupted');
    expect(repo2.list()[0]!.receivedBytes).toBe(90);
    dbs.push(db2);
  });

  it('remove() of a missing id is a no-op; remove() of a present id persists', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dlr3-'));
    dirs.push(dir);
    const p = path.join(dir, 'test.db');
    const db = new Db(p);
    const repo = new DownloadsRepo({ db } as unknown as AppContext);
    expect(() => repo.remove('missing')).not.toThrow();
    repo.upsert(item('dl-1', 'completed'));
    repo.remove('dl-1');
    expect(repo.list()).toHaveLength(0);
    db.close();
    dbs.push(db);
    const db2 = new Db(p);
    dbs.push(db2);
    expect(new DownloadsRepo({ db: db2 } as unknown as AppContext).list()).toHaveLength(0);
  });

  it('a row with an unknown state string passes through list() unchanged (no validation)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dlr4-'));
    dirs.push(dir);
    const db = new Db(path.join(dir, 'test.db'));
    dbs.push(db);
    db.run(
      `INSERT INTO downloads (id, url, filename, save_path, total_bytes, received_bytes, state, paused, start_time, end_time, mime_type, danger)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      'dl-x', 'https://ex.example/x', 'x.bin', '/tmp/x.bin', 10, 5, 'mysterious', 0, T0, null, '', 0,
    );
    const repo = new DownloadsRepo({ db } as unknown as AppContext);
    expect(repo.list()[0]!.state).toBe('mysterious');
  });
});
