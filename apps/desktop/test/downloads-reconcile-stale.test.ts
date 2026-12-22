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

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_700_000_000_000);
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
  startTime: 1_700_000_000_000, endTime, mimeType: '', danger: false,
});

function openManager() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dlrec-'));
  dirs.push(dir);
  const db = new Db(path.join(dir, 'test.db'));
  dbs.push(db);
  const repo = new DownloadsRepo({ db } as unknown as AppContext);
  const ctx = { downloads: repo, windows: { broadcast() {} } } as unknown as AppContext;
  return { db, repo, manager: new DownloadManager(ctx) };
}

describe('DownloadsManager.reconcileStale', () => {
  it('progressing and paused become interrupted; endTime set only when null', () => {
    const { repo, manager } = openManager();
    repo.upsert(item('a', 'progressing'));
    repo.upsert(item('b', 'paused', 12345));
    repo.upsert(item('c', 'completed'));
    repo.upsert(item('d', 'failed'));
    manager.reconcileStale();
    const byId = Object.fromEntries(repo.list().map((r) => [r.id, r]));
    expect(byId['a']!.state).toBe('interrupted');
    expect(byId['a']!.endTime).toBe(1_700_000_000_000); // filled from clock
    expect(byId['a']!.paused).toBe(false);
    expect(byId['b']!.state).toBe('interrupted');
    expect(byId['b']!.endTime).toBe(12345); // preserved
    expect(byId['c']!.state).toBe('completed'); // terminal untouched
    expect(byId['d']!.state).toBe('interrupted'); // unknown state reads back as interrupted
  });

  it('idempotent: a second reconcile leaves rows unchanged', () => {
    const { repo, manager } = openManager();
    repo.upsert(item('a', 'progressing'));
    manager.reconcileStale();
    const before = repo.list();
    manager.reconcileStale();
    expect(repo.list()).toEqual(before);
  });

  it('empty repo is a no-op', () => {
    const { repo, manager } = openManager();
    expect(() => manager.reconcileStale()).not.toThrow();
    expect(repo.list()).toHaveLength(0);
  });
});
