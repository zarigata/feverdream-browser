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
        // Unknown states ("failed" is not one the app writes) read back as interrupted, a terminal state.
        const readBack = (s: DownloadState) => (s === 'failed' ? 'interrupted' : s);
        const shouldAbsorb = TERMINAL.includes(readBack(from)) && LIVE.includes(to);
        expect(stored.state, `${from} -> ${to}`).toBe(readBack(shouldAbsorb ? from : to));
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

  it('seeded: any live-event order ending in a terminal state converges to it', () => {
    // Fixed-seed LCG (42) generates live events; the terminal event is
    // always applied last. Shuffling the live events (two different
    // orders) must not change the final state or receivedBytes.
    let state = 42n;
    const next = (): number => {
      state = (state * 6364136223846793005n + 1442695040888963407n) & ((1n << 64n) - 1n);
      return Number(state >> 33n) % 100;
    };
    for (let trial = 0; trial < 20; trial++) {
      const liveEvents: DownloadState[] = Array.from({ length: 6 }, () => (next() % 2 === 0 ? 'progressing' : 'paused'));
      const terminal = TERMINAL[next() % TERMINAL.length]!;
      const shuffled = [...liveEvents].reverse(); // second equivalent order
      const run = (events: DownloadState[]) => {
        const repo = openRepo();
        events.forEach((s, i) => repo.upsert(item(s, i * 10)));
        repo.upsert(item(terminal, 999));
        return repo.list()[0]!;
      };
      const a = run(liveEvents);
      const b = run(shuffled);
      expect(a.state, `trial ${trial}`).toBe(terminal);
      expect(b.state, `trial ${trial}`).toBe(terminal);
      expect(a.receivedBytes).toBe(999);
      expect(b.receivedBytes).toBe(999);
    }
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
