import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { HistoryRepo } from '../src/main/history';
import type { AppContext } from '../src/main/contracts';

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

function openHistory() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-hist-'));
  dirs.push(dir);
  const db = new Db(path.join(dir, 'test.db'));
  dbs.push(db);
  const history = new HistoryRepo({ db } as unknown as AppContext);
  for (let i = 0; i < 5; i++) {
    history.add({ url: `https://h${i}.example/`, title: `H${i}` });
    vi.advanceTimersByTime(1000);
  }
  return history;
}

describe('HistoryService recent/search boundCount (-1, 0, +1)', () => {
  it('limit -1 clamps to 0 (empty), 0 stays 0, 1 returns exactly 1', () => {
    const h = openHistory();
    expect(h.recent({ limit: -1 })).toHaveLength(0);
    expect(h.recent({ limit: 0 })).toHaveLength(0);
    expect(h.recent({ limit: 1 })).toHaveLength(1);
    expect(h.recent({ limit: 1 }).map((e) => e.url)).toEqual(['https://h4.example/']);
  });

  it('fractional limits floor: 0.9 -> 0, 2.9 -> 2', () => {
    const h = openHistory();
    expect(h.recent({ limit: 0.9 })).toHaveLength(0);
    expect(h.recent({ limit: 2.9 })).toHaveLength(2);
  });

  it('NaN, Infinity, and non-numbers fall back to the 200 default (all 5 rows)', () => {
    const h = openHistory();
    expect(h.recent({ limit: NaN })).toHaveLength(5);
    expect(h.recent({ limit: Infinity })).toHaveLength(5);
    expect(h.recent({ limit: '2' as never })).toHaveLength(5);
    expect(h.recent({ limit: undefined })).toHaveLength(5);
  });

  it('offset -1 clamps to 0 (same as no offset); offset beyond rows is empty', () => {
    const h = openHistory();
    expect(h.recent({ offset: -1 })).toHaveLength(5);
    expect(h.recent({ offset: 4, limit: 1 }).map((e) => e.url)).toEqual(['https://h0.example/']);
    expect(h.recent({ offset: 5 })).toHaveLength(0);
    expect(h.recent({ offset: 99 })).toHaveLength(0);
  });

  it('search honours the same bound: -1 -> empty, 1 -> top match only', () => {
    const h = openHistory();
    expect(h.search('h', -1)).toHaveLength(0);
    expect(h.search('h', 1).map((e) => e.url)).toEqual(['https://h4.example/']);
    expect(h.search('h', NaN)).toHaveLength(5);
    expect(h.search('   ', 2)).toHaveLength(2); // blank query falls back to recent
  });
});
