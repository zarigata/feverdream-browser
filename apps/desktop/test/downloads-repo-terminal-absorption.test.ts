import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { DownloadsRepo } from '../src/main/downloads';
import type { AppContext } from '../src/main/contracts';
import type { DownloadItem } from '../src/shared/types';

const dirs: string[] = [];
const dbs: Db[] = [];
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

function makeRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dl-'));
  dirs.push(dir);
  const db = new Db(path.join(dir, 'test.db'));
  dbs.push(db);
  return new DownloadsRepo({ db } as unknown as AppContext);
}

function item(id: string, state: DownloadItem['state'], receivedBytes = 0): DownloadItem {
  return {
    id,
    url: `https://example.com/${id}.zip`,
    filename: `${id}.zip`,
    savePath: `/tmp/${id}.zip`,
    totalBytes: 1000,
    receivedBytes,
    state,
    paused: state === 'paused',
    startTime: 1000,
    mimeType: 'application/zip',
  };
}

describe('DownloadsRepo: terminal absorption and clear semantics', () => {
  it('late progressing/paused events after completed are absorbed', () => {
    const repo = makeRepo();
    repo.upsert(item('d1', 'progressing', 500));
    repo.upsert(item('d1', 'completed', 1000));
    repo.upsert(item('d1', 'progressing', 999)); // stale
    repo.upsert(item('d1', 'paused', 999)); // stale
    expect(repo.get('d1')?.state).toBe('completed');
    expect(repo.get('d1')?.receivedBytes).toBe(1000);
  });

  it('late progressing after cancelled is absorbed; terminal→terminal reconcile allowed', () => {
    const repo = makeRepo();
    repo.upsert(item('d2', 'cancelled', 300));
    repo.upsert(item('d2', 'progressing', 900));
    expect(repo.get('d2')?.state).toBe('cancelled');
    expect(repo.get('d2')?.receivedBytes).toBe(300);
    repo.upsert(item('d2', 'interrupted', 350));
    expect(repo.get('d2')?.state).toBe('interrupted');
  });

  it('paused after interrupted is absorbed (all terminal states)', () => {
    const repo = makeRepo();
    repo.upsert(item('d3', 'interrupted', 100));
    repo.upsert(item('d3', 'paused', 200));
    expect(repo.get('d3')?.state).toBe('interrupted');
  });

  it('clear(keepActive) removes finished only; clear(false) removes all', () => {
    const repo = makeRepo();
    repo.upsert(item('keep', 'progressing', 10));
    repo.upsert(item('pause', 'paused', 20));
    repo.upsert(item('done', 'completed', 1000));
    repo.upsert(item('gone', 'cancelled', 30));
    repo.clear(true);
    expect(repo.list().map((d) => d.id).sort()).toEqual(['keep', 'pause']);
    repo.clear(false);
    expect(repo.list()).toEqual([]);
  });
});
