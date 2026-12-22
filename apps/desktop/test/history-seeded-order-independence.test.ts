import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { HistoryRepo } from '../src/main/history';
import type { AppContext } from '../src/main/contracts';

const dirs: string[] = [];
const dbs: Db[] = [];
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

function makeRepo(): HistoryRepo {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-hist-'));
  dirs.push(dir);
  const db = new Db(path.join(dir, 'test.db'));
  dbs.push(db);
  return new HistoryRepo({ db } as unknown as AppContext);
}

// Deterministic LCG — same seed, two orders.
function lcg(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32);
}

const URLS = [
  'https://example.com/a',
  'https://EXAMPLE.COM/a', // case variant — same canonical key
  'https://example.com:443/a', // default-port variant — same canonical key
  'https://example.com/a#frag',
  'https://other.net/b',
  'https://sub.example.com/c',
];

// Invariant: the canonical key set (url strings) must be identical no matter
// which spelling arrived first, and visit_count sums must agree across the
// two runs for each canonical key.
function runSequence(order: number[], repo: HistoryRepo): Map<string, number> {
  order.forEach((idx, i) => {
    repo.add({ url: URLS[idx], title: `t${i}`, transition: 'link' });
  });
  return new Map(repo.all().map((e) => [e.url, e.visitCount]));
}

describe('HistoryRepo: seeded order-independence of canonical keys', () => {
  it('case/port spellings of one URL collapse to one row with full visit count', () => {
    const repo = makeRepo();
    repo.add({ url: 'https://EXAMPLE.COM:443/a', title: 'first' });
    repo.add({ url: 'https://example.com/a', title: 'second' });
    repo.add({ url: 'https://Example.Com/a', title: 'third' });
    const rows = repo.all();
    expect(rows).toHaveLength(1);
    expect(rows[0].visitCount).toBe(3);
    expect(rows[0].title).toBe('third');
  });

  it('two seeded permutations produce identical canonical key sets and visit totals', () => {
    const rnd = lcg(185);
    const orderA = [...Array(30).keys()].map(() => Math.floor(rnd() * URLS.length));
    const orderB = [...orderA].reverse();
    // Same multiset, different arrival order.
    expect([...orderA].sort((a, b) => a - b)).toEqual([...orderB].sort((a, b) => a - b));

    const totalsA = runSequence(orderA, makeRepo());
    const totalsB = runSequence(orderB, makeRepo());
    expect([...totalsA.keys()].sort()).toEqual([...totalsB.keys()].sort());
    // Every URL added within the dedupe window collapses: total visits equal
    // the number of adds, whatever the permutation.
    expect([...totalsA.values()].reduce((a, b) => a + b, 0)).toBe(30);
    expect([...totalsB.values()].reduce((a, b) => a + b, 0)).toBe(30);
  });

  it('interleaving updateTitle and add keeps titles bound to the canonical row', () => {
    const repo = makeRepo();
    repo.add({ url: 'https://EXAMPLE.com:443/x', title: '' });
    repo.updateTitle('https://example.com/x', 'Real Title');
    repo.add({ url: 'https://example.com/x', title: '' });
    const rows = repo.all();
    expect(rows).toHaveLength(1);
    expect(rows[0].visitCount).toBe(2);
    expect(rows[0].title).toBe('Real Title');
  });

  it('non-http(s) and internal URLs are never stored', () => {
    const repo = makeRepo();
    repo.add({ url: 'feverdream://settings', title: 'Settings' });
    repo.add({ url: 'javascript:alert(1)', title: 'x' });
    repo.add({ url: 'not a url', title: 'x' });
    expect(repo.all()).toHaveLength(0);
  });
});
