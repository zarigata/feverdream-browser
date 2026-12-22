import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { DownloadsRepo } from '../src/main/downloads';
import type { AppContext } from '../src/main/contracts';
import type { DownloadItem } from '../src/shared/types';

const dirs: string[] = [];
const dbs: Db[] = [];

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(1_700_000_000_000); });
afterEach(() => {
  vi.useRealTimers();
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

function openRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dl-seq-'));
  dirs.push(dir);
  const db = new Db(path.join(dir, 'test.db'));
  dbs.push(db);
  return new DownloadsRepo({ db } as unknown as AppContext);
}

type Ev = { id: string; state: DownloadItem['state']; received: number; endTime?: number };
function item(ev: Ev): DownloadItem {
  return {
    id: ev.id,
    url: `https://example/${ev.id}`,
    filename: `${ev.id}.zip`,
    savePath: `/tmp/${ev.id}.zip`,
    totalBytes: 1000,
    receivedBytes: ev.received,
    state: ev.state,
    paused: ev.state === 'paused',
    startTime: 1_700_000_000_000,
    mimeType: 'application/zip',
    ...(ev.endTime !== undefined ? { endTime: ev.endTime } : {}),
  };
}

describe('DownloadsRepo event-sequence convergence', () => {
  it('late progressing after completed does not resurrect the download (both orders)', () => {
    const late: Ev = { id: 'd1', state: 'progressing', received: 999 };
    const done: Ev = { id: 'd1', state: 'completed', received: 1000, endTime: 1_700_000_000_100 };
    const a = openRepo();
    a.upsert(item(done)); a.upsert(item(late));
    expect(a.get('d1')!.state).toBe('completed');
    expect(a.get('d1')!.receivedBytes).toBe(1000);
    // Forward order: progress then complete — terminal wins too.
    const b = openRepo();
    b.upsert(item(late)); b.upsert(item(done));
    expect(b.get('d1')!.state).toBe('completed');
    expect(b.get('d1')!.receivedBytes).toBe(1000);
  });

  it('cancelled absorbs later paused and progressing, in either order', () => {
    const cancelled: Ev = { id: 'd2', state: 'cancelled', received: 400, endTime: 1_700_000_000_050 };
    const paused: Ev = { id: 'd2', state: 'paused', received: 400 };
    const progressing: Ev = { id: 'd2', state: 'progressing', received: 500 };
    for (const seq of [[cancelled, paused], [paused, cancelled], [cancelled, progressing], [progressing, cancelled]]) {
      const repo = openRepo();
      for (const ev of seq) repo.upsert(item(ev));
      expect(repo.get('d2')!.state).toBe('cancelled');
      // The terminal event always wins; late non-terminal events are absorbed.
      expect(repo.get('d2')!.receivedBytes).toBe(400);
    }
  });

  it('terminal-to-terminal reconcile is allowed (interrupted supersedes completed)', () => {
    const repo = openRepo();
    repo.upsert(item({ id: 'd3', state: 'completed', received: 1000, endTime: 1_700_000_000_100 }));
    repo.upsert(item({ id: 'd3', state: 'interrupted', received: 1000, endTime: 1_700_000_000_200 }));
    expect(repo.get('d3')!.state).toBe('interrupted');
    expect(repo.get('d3')!.endTime).toBe(1_700_000_000_200);
  });

  it('seeded random event streams: final state always terminal-or-last-event', () => {
    let state = 169 >>> 0;
    const next = () => { state = (state * 1664525 + 1013904223) >>> 0; return state / 0x100000000; };
    const states: DownloadItem['state'][] = ['progressing', 'paused', 'completed', 'cancelled', 'interrupted'];
    for (let trial = 0; trial < 20; trial++) {
      const repo = openRepo();
      let seenTerminal: Ev | null = null;
      for (let i = 0; i < 10; i++) {
        const ev: Ev = {
          id: 'dl',
          state: states[Math.floor(next() * states.length)]!,
          received: Math.floor(next() * 1001),
          ...(next() > 0.5 ? { endTime: 1_700_000_000_000 + i } : {}),
        };
        if (!seenTerminal && (ev.state === 'completed' || ev.state === 'cancelled' || ev.state === 'interrupted')) seenTerminal = ev;
        repo.upsert(item(ev));
      }
      const final = repo.get('dl')!;
      if (seenTerminal) {
        expect(['completed', 'cancelled', 'interrupted']).toContain(final.state);
      }
    }
  });

  it('clear(keepActive=true) removes only finished rows; clear(false) removes all', () => {
    const repo = openRepo();
    repo.upsert(item({ id: 'act1', state: 'progressing', received: 10 }));
    repo.upsert(item({ id: 'act2', state: 'paused', received: 20 }));
    repo.upsert(item({ id: 'done', state: 'completed', received: 1000, endTime: 1_700_000_000_100 }));
    repo.clear(true);
    expect(repo.list().map((d) => d.id).sort()).toEqual(['act1', 'act2']);
    repo.clear(false);
    expect(repo.list()).toEqual([]);
  });
});
