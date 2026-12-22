import { describe, it, expect, afterEach, vi, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { HistoryRepo } from '../src/main/history';
import type { AppContext } from '../src/main/contracts';

const T0 = 1_700_000_000_000;
const WINDOW = 60 * 60 * 1000; // DEDUPE_WINDOW_MS

const dirs: string[] = [];
const dbs: Db[] = [];

function openRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-hdw-'));
  dirs.push(dir);
  const db = new Db(path.join(dir, 'test.db'));
  dbs.push(db);
  return new HistoryRepo({ db } as unknown as AppContext);
}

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

describe('HistoryRepo dedupe window sequence equivalence', () => {
  it('interleaved visits within the window collapse to one row per canonical URL', () => {
    const repo = openRepo();
    repo.add({ url: 'https://a.example/', title: 'A1' });
    repo.add({ url: 'https://b.example/', title: 'B1' });
    vi.advanceTimersByTime(WINDOW - 1); // still inside the window
    repo.add({ url: 'HTTPS://A.EXAMPLE:443/', title: 'A2' }); // case/port variant of A
    repo.add({ url: 'https://b.example/', title: 'B2' });
    const rows = repo.all();
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.url).sort()).toEqual(['https://a.example/', 'https://b.example/']);
    expect(rows.every((r) => r.visitCount === 2)).toBe(true);
    expect(rows.find((r) => r.url === 'https://a.example/')!.title).toBe('A2');
  });

  it('visits at WINDOW + 1 create a second row; updateTitle touches only the latest', () => {
    const repo = openRepo();
    repo.add({ url: 'https://a.example/', title: 'first' });
    vi.advanceTimersByTime(WINDOW + 1); // outside the window
    repo.add({ url: 'https://a.example/', title: 'second' });
    expect(repo.all()).toHaveLength(2);
    repo.updateTitle('https://a.example/', 'renamed');
    const rows = repo.recent({ limit: 10 });
    expect(rows[0]!.title).toBe('renamed'); // latest row
    expect(rows[1]!.title).toBe('first'); // older row untouched
  });

  it('search boundCount: -1, 0, 1.9, NaN, Infinity and empty-query fallback', () => {
    const repo = openRepo();
    for (let i = 0; i < 3; i++) repo.add({ url: `https://match-${i}.example/`, title: `match ${i}` });
    expect(repo.search('match', -1)).toHaveLength(0); // clamped to 0
    expect(repo.search('match', 0)).toHaveLength(0);
    expect(repo.search('match', 1.9)).toHaveLength(1); // floored
    expect(repo.search('match', NaN)).toHaveLength(3); // fallback 50 (all 3)
    expect(repo.search('match', Infinity)).toHaveLength(3); // fallback 50
    expect(repo.search('', 1)).toHaveLength(1); // empty query -> recent({limit: max})
    expect(repo.search('   ', 2)).toHaveLength(2);
    expect(repo.recent({ limit: -1 })).toHaveLength(0);
    expect(repo.recent({ limit: 1.9, offset: -5 })).toHaveLength(1); // offset clamped to 0
  });

  it('visit exactly at WINDOW boundary collapses (<= window)', () => {
    const repo = openRepo();
    repo.add({ url: 'https://a.example/', title: 'A1' });
    vi.advanceTimersByTime(WINDOW); // exactly 3600000 ms later
    repo.add({ url: 'https://a.example/', title: 'A2' });
    expect(repo.all()).toHaveLength(1);
    expect(repo.all()[0]!.visitCount).toBe(2);
  });
});
