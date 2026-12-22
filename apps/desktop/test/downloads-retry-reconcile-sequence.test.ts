import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { DownloadsRepo } from '../src/main/downloads';
import { DownloadManager } from '../src/main/downloads-manager';
import type { AppContext } from '../src/main/contracts';
import type { DownloadItem, DownloadState } from '../src/shared/types';

const dirs: string[] = [];
const dbs: Db[] = [];
const T0 = 1_700_000_000_000;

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

const item = (id: string, state: DownloadState, endTime: number | null = null): DownloadItem => ({
  id, url: `https://ex.example/${id}`, filename: `${id}.bin`, savePath: `/tmp/${id}.bin`,
  totalBytes: 100, receivedBytes: 10, state, paused: state === 'paused',
  startTime: T0, endTime, mimeType: '', danger: false,
});

function openManager() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dl-seq-'));
  dirs.push(dir);
  const db = new Db(path.join(dir, 'test.db'));
  dbs.push(db);
  const repo = new DownloadsRepo({ db } as unknown as AppContext);
  const ctx = { downloads: repo, windows: { broadcast() {} } } as unknown as AppContext;
  return { db, repo, manager: new DownloadManager(ctx) };
}

describe('DownloadManager retry / reconcile sequence', () => {
  it('reconcileStale is idempotent and terminal rows are untouched', () => {
    const { repo, manager } = openManager();
    repo.upsert(item('a', 'progressing'));
    repo.upsert(item('b', 'paused'));
    repo.upsert(item('c', 'completed', 42));
    repo.upsert(item('d', 'cancelled', 43));
    repo.upsert(item('e', 'interrupted', 44));
    manager.reconcileStale();
    vi.setSystemTime(T0 + 60_000);
    manager.reconcileStale(); // second pass: no state or endTime drift
    const byId = Object.fromEntries(repo.list().map((r) => [r.id, r]));
    expect(byId['a']).toMatchObject({ state: 'interrupted', paused: false, endTime: T0 });
    expect(byId['b']).toMatchObject({ state: 'interrupted', paused: false, endTime: T0 });
    expect(byId['c']).toMatchObject({ state: 'completed', endTime: 42 });
    expect(byId['d']).toMatchObject({ state: 'cancelled', endTime: 43 });
    expect(byId['e']).toMatchObject({ state: 'interrupted', endTime: 44 });
  });

  it('retry on missing / active rows is a no-op (no state change)', async () => {
    const { repo, manager } = openManager();
    repo.upsert(item('active', 'progressing'));
    repo.upsert(item('paused', 'paused'));
    await manager.retry('does-not-exist');
    await manager.retry('active');
    await manager.retry('paused');
    expect(repo.get('active')!.state).toBe('progressing');
    expect(repo.get('paused')!.state).toBe('paused');
    expect(repo.list()).toHaveLength(2);
  });

  it('retry on terminal rows does not throw (electron import fails headless, caught)', async () => {
    const { repo, manager } = openManager();
    for (const state of ['completed', 'failed', 'cancelled', 'interrupted'] as const) {
      repo.upsert(item(state, state, T0));
      await expect(manager.retry(state)).resolves.toBeUndefined();
      // Row itself is untouched by the (failed) retry attempt.
      expect(repo.get(state)!.state).toBe(state === 'failed' ? 'interrupted' : state);
    }
  });

  it('pause/resume/cancel on unknown ids are no-ops', () => {
    const { repo, manager } = openManager();
    repo.upsert(item('a', 'progressing'));
    expect(() => manager.pause('nope')).not.toThrow();
    expect(() => manager.resume('nope')).not.toThrow();
    expect(() => manager.cancel('nope')).not.toThrow();
    expect(repo.get('a')!.state).toBe('progressing');
  });

  it('remove() on unknown id is a no-op; on known id deletes the row', () => {
    const { repo, manager } = openManager();
    repo.upsert(item('a', 'completed', T0));
    manager.remove('nope');
    expect(repo.list()).toHaveLength(1);
    manager.remove('a');
    expect(repo.list()).toHaveLength(0);
  });
});
