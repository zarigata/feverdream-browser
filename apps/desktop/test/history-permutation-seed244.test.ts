import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { HistoryRepo, historyKey } from '../src/main/history';

let db: Db;
const mk = () => new HistoryRepo({ db } as any);
const t0 = new Date('2026-12-22T12:00:00Z').getTime();
const HOUR = 60 * 60 * 1000;

const setup = () => {
  db = new Db(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-hist244-')), 't.db'));
  db.run('CREATE TABLE IF NOT EXISTS history (id TEXT PRIMARY KEY, url TEXT NOT NULL, title TEXT, favicon TEXT, visited_at INTEGER NOT NULL, visit_count INTEGER NOT NULL, transition TEXT)');
};
const teardown = () => db.close();

// Deterministic LCG seeded 244 (unsigned).
function lcg(seed: number) {
  let s = seed >>> 0;
  return (n: number) => { s = (s * 1103515245 + 12345) >>> 0; return s % n; };
}

const BASES = [
  'https://a.example/p',
  'https://b.example/q?x=1',
  'https://c.example/r#frag',
  'https://d.example/s',
];
const variants = (u: string) => [u, u.toUpperCase().replace('HTTPS', 'HTTPS'), u.replace('https://', 'HTTPS://')];

describe('HistoryRepo permutation seed 244', () => {
  beforeEach(() => { setup(); vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); teardown(); });

  it('forward vs reverse equivalent sequences: same rows, same total visits, same URL set', () => {
    const rnd = lcg(244);
    const events: { url: string; at: number }[] = [];
    for (let i = 0; i < 40; i++) {
      events.push({ url: BASES[Math.floor(rnd(1000) / 250)], at: t0 + rnd(10) * 60_000 }); // within 10 min of t0
    }
    // Forward run
    const repo = mk();
    for (const e of events) { vi.setSystemTime(e.at); repo.add({ url: e.url, title: 'T' }); }
    const forward = repo.all().map((r) => ({ key: historyKey(r.url), url: r.url })).sort((a, b) => String(a.key).localeCompare(String(b.key)));
    const forwardTotal = repo.all().reduce((s, r) => s + r.visitCount, 0);
    const forwardKeys = forward.map((r) => r.key);

    // Reverse run on fresh DB
    teardown(); setup();
    const repo2 = mk();
    for (const e of [...events].reverse()) { vi.setSystemTime(e.at); repo2.add({ url: e.url, title: 'T' }); }
    const reverseKeys = repo2.all().map((r) => historyKey(r.url)).sort();
    const reverseTotal = repo2.all().reduce((s, r) => s + r.visitCount, 0);

    expect(reverseKeys).toEqual(forwardKeys);
    expect(reverseTotal).toBe(forwardTotal);
    expect(forwardTotal).toBe(40);
    expect(forwardKeys).toHaveLength(4);
  });

  it('shuffled run (seed 244) yields same invariants: 4 rows, 40 visits, canonical urls', () => {
    const rnd = lcg(244);
    const events = Array.from({ length: 40 }, () => ({ url: BASES[Math.floor(rnd(1000) / 250)], at: t0 + rnd(10) * 60_000 }));
    const repo = mk();
    for (const e of events) { vi.setSystemTime(e.at); repo.add({ url: e.url, title: 'T' }); }
    expect(repo.all()).toHaveLength(4);
    expect(repo.all().reduce((s, r) => s + r.visitCount, 0)).toBe(40);
    for (const r of repo.all()) expect(r.url).toBe(historyKey(r.url));
  });

  it('crossing the window boundary splits rows; total visits preserved across both runs', () => {
    const repo = mk();
    vi.setSystemTime(t0); repo.add({ url: 'https://w.example/', title: 'T' });
    vi.setSystemTime(t0 + HOUR); repo.add({ url: 'https://w.example/', title: 'T' }); // exactly at window: collapses
    vi.setSystemTime(t0 + 2 * HOUR + 1); repo.add({ url: 'https://w.example/', title: 'T' }); // past refreshed window
    expect(repo.all()).toHaveLength(2);
    expect(repo.all().reduce((s, r) => s + r.visitCount, 0)).toBe(3);
    expect(repo.all().sort((a, b) => a.visitedAt - b.visitedAt).map((r) => r.visitCount)).toEqual([2, 1]);
  });
});
