import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { HistoryRepo } from '../src/main/history';
import type { AppContext } from '../src/main/contracts';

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

function seedFive() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-hp-'));
  dirs.push(dir);
  const db = new Db(path.join(dir, 'test.db'));
  dbs.push(db);
  const repo = new HistoryRepo({ db } as unknown as AppContext);
  for (let i = 1; i <= 5; i++) {
    repo.add({ url: `https://ex.example/${i}`, title: `page ${i}` });
    vi.advanceTimersByTime(1000);
  }
  return repo;
}

describe('HistoryRepo.recent pagination boundaries', () => {
  it('limit -1 and 0 return nothing; limit 1 returns the newest; 1.9 floors to 1', () => {
    const repo = seedFive();
    expect(repo.recent({ limit: -1 })).toHaveLength(0);
    expect(repo.recent({ limit: 0 })).toHaveLength(0);
    expect(repo.recent({ limit: 1 })[0]!.url).toBe('https://ex.example/5');
    expect(repo.recent({ limit: 1.9 })).toHaveLength(1);
    expect(repo.recent({ limit: 5 })).toHaveLength(5);
    expect(repo.recent({ limit: 6 })).toHaveLength(5);
  });

  it('offset -1 behaves as 0; offset 1 + limit 2 pages the next two', () => {
    const repo = seedFive();
    expect(repo.recent({ offset: -1 }).map((r) => r.url)).toEqual(
      ['5', '4', '3', '2', '1'].map((n) => `https://ex.example/${n}`),
    );
    expect(repo.recent({ offset: 1, limit: 2 }).map((r) => r.url)).toEqual(
      ['https://ex.example/4', 'https://ex.example/3'],
    );
    expect(repo.recent({ offset: 4, limit: 1 }).map((r) => r.url)).toEqual(['https://ex.example/1']);
  });

  it('offset at and past the end returns empty; NaN/Infinity fall back to defaults', () => {
    const repo = seedFive();
    expect(repo.recent({ offset: 5 })).toHaveLength(0);
    expect(repo.recent({ offset: 6 })).toHaveLength(0);
    expect(repo.recent({ limit: NaN })).toHaveLength(5); // fallback 200
    expect(repo.recent({ offset: NaN })).toHaveLength(5); // fallback 0
    expect(repo.recent({ limit: Infinity })).toHaveLength(5);
    expect(repo.recent()).toHaveLength(5);
  });

  it('pages concatenate without overlap: limit 2 offsets 0,2,4 cover all five once', () => {
    const repo = seedFive();
    const pages = [0, 2, 4].flatMap((offset) => repo.recent({ offset, limit: 2 }).map((r) => r.url));
    expect(pages).toEqual(['5', '4', '3', '2', '1'].map((n) => `https://ex.example/${n}`));
    expect(new Set(pages).size).toBe(5);
  });
});
