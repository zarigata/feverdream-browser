import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { DownloadsRepo } from '../src/main/downloads';
import type { AppContext } from '../src/main/contracts';
import type { DownloadItem, DownloadState } from '../src/shared/types';

const STATES: DownloadState[] = ['progressing', 'paused', 'completed', 'cancelled', 'interrupted', 'failed'];
const TERMINAL: DownloadState[] = ['completed', 'cancelled', 'interrupted'];
const LIVE: DownloadState[] = ['progressing', 'paused'];

const dirs: string[] = [];
const dbs: Db[] = [];

function openRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dl-'));
  dirs.push(dir);
  const db = new Db(path.join(dir, 'test.db'));
  dbs.push(db);
  return new DownloadsRepo({ db } as unknown as AppContext);
}

const item = (state: DownloadState, receivedBytes = 0): DownloadItem => ({
  id: 'dl-1', url: 'https://ex.example/f.bin', filename: 'f.bin',
  savePath: '/tmp/f.bin', totalBytes: 100, receivedBytes, state,
  paused: state === 'paused', startTime: 1000, endTime: null,
  mimeType: '', danger: false,
});

afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

describe('DownloadsRepo state transition matrix', () => {
  it('live→anything applies; terminal→live is absorbed; terminal→terminal applies', () => {
    for (const from of STATES) {
      for (const to of STATES) {
        const repo = openRepo();
        repo.upsert(item(from, 10));
        repo.upsert(item(to, 20));
        const stored = repo.list()[0]!;
        const shouldAbsorb = TERMINAL.includes(from) && LIVE.includes(to);
        expect(stored.state, `${from} -> ${to}`).toBe(shouldAbsorb ? from : to);
        expect(stored.receivedBytes, `${from} -> ${to}`).toBe(shouldAbsorb ? 10 : 20);
      }
    }
  });

  it('clear(keepActive=true) removes only non-live rows; clear(false) removes all', () => {
    const repo = openRepo();
    for (const state of STATES) {
      repo.upsert({ ...item(state), id: `dl-${state}` });
    }
    repo.clear(true);
    expect(repo.list().map((d) => d.state).sort()).toEqual(['paused', 'progressing']);
    repo.clear(false);
    expect(repo.list()).toHaveLength(0);
  });

  it('re-upserting the same id replaces the row, never duplicates it', () => {
    const repo = openRepo();
    repo.upsert(item('progressing', 1));
    repo.upsert(item('paused', 2));
    repo.upsert(item('completed', 100));
    expect(repo.list()).toHaveLength(1);
    expect(repo.list()[0]!.state).toBe('completed');
  });
});
