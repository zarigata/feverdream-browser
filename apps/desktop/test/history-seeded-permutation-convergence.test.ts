import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { HistoryRepo } from '../src/main/history';
import type { AppContext } from '../src/main/contracts';

const dirs: string[] = [];
const dbs: Db[] = [];
const T0 = 1_700_000_000_000;
const HOUR = 3_600_000;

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

function openRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-hist-perm-'));
  dirs.push(dir);
  const db = new Db(path.join(dir, 'test.db'));
  dbs.push(db);
  return new HistoryRepo({ db } as unknown as AppContext);
}

function replay(visits: { url: string; at: number; title?: string }[]) {
  const repo = openRepo();
  for (const v of visits) {
    vi.setSystemTime(v.at);
    repo.add({ url: v.url, title: v.title ?? v.url });
  }
  return repo
    .all()
    .map(({ url, visitedAt, visitCount }) => ({ url, visitedAt, visitCount }))
    .sort((a, b) => a.url.localeCompare(b.url));
}

/** Deterministic LCG (seed 137) Fisher-Yates shuffle. */
function shuffled<T>(items: T[], seed: number): T[] {
  let s = seed >>> 0;
  const next = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s;
  };
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = next() % (i + 1);
    [arr[i], arr[j]] = [arr[j]!, arr[i]!];
  }
  return arr;
}

describe('HistoryRepo seeded permutation convergence', () => {
  it('distinct URLs spaced >1h: forward vs shuffled replay yields identical rows', () => {
    // 12 distinct URLs (canonical keys), 2h apart: dedupe never triggers.
    const visits = Array.from({ length: 12 }, (_, i) => ({
      url: `https://host${i}.example/p${i % 3}`,
      at: T0 + i * 2 * HOUR,
    }));
    const forward = replay(visits);
    const permuted = replay(shuffled(visits, 137));
    expect(permuted).toEqual(forward);
    expect(forward).toHaveLength(12);
    expect(forward.every((r) => r.visitCount === 1)).toBe(true);
  });

  it('canonical-key variants of one URL spaced >1h merge to the same row set', () => {
    const variants = [
      { url: 'https://EXAMPLE.com:443/', at: T0 },
      { url: 'https://example.com', at: T0 + 2 * HOUR },
      { url: 'https://example.com/', at: T0 + 4 * HOUR },
    ];
    // All three canonicalize to the same key but are >1h apart: 3 rows in
    // both orders (dedupe window not triggered), identical projection.
    const forward = replay(variants);
    const permuted = replay(shuffled(variants, 137));
    expect(permuted).toEqual(forward);
    expect(forward).toHaveLength(3);
    expect(new Set(forward.map((r) => r.url)).size).toBe(1);
  });

  it('same URL within 1h window: visitCount converges, visitedAt is last-write-wins', () => {
    const visits = [
      { url: 'https://same.example/', at: T0 },
      { url: 'https://same.example/', at: T0 + 1000 },
      { url: 'https://same.example/', at: T0 + 2000 },
    ];
    const forward = replay(visits);
    const reverse = replay([...visits].reverse());
    expect(forward).toHaveLength(1);
    expect(reverse).toHaveLength(1);
    // Counts are order-invariant.
    expect(forward[0]!.visitCount).toBe(3);
    expect(reverse[0]!.visitCount).toBe(3);
    // visited_at is the timestamp of whichever visit replayed last
    // (add() overwrites unconditionally, even with an older clock).
    expect(forward[0]!.visitedAt).toBe(T0 + 2000);
    expect(reverse[0]!.visitedAt).toBe(T0);
  });
});
