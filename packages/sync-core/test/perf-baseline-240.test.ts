import { describe, it, expect } from 'vitest';
import { filterByCollection, sortRecords, mergeBundles, type SyncRecord } from '../src/index';

const N = 10_000;
const recs: SyncRecord[] = Array.from({ length: N }, (_, i) => ({
  id: `bookmarks:r${i}`,
  collection: (['bookmarks', 'passwords', 'history', 'settings'] as const)[i % 4],
  recordId: `r${i}`,
  version: 1,
  updatedAt: i,
  deleted: false,
  clock: { dev1: i + 1 },
  ciphertext: 'x',
}));

describe('sync-core performance baseline (v240)', () => {
  it('filterByCollection: exact count, fast enough', () => {
    const t0 = performance.now();
    for (let k = 0; k < 100; k++) expect(filterByCollection(recs, 'bookmarks')).toHaveLength(2500);
    expect(performance.now() - t0).toBeLessThan(1000);
  });

  it('sortRecords: total order, non-mutating, fast enough', () => {
    const before = recs[0].id;
    const t0 = performance.now();
    for (let k = 0; k < 100; k++) sortRecords(recs);
    expect(performance.now() - t0).toBeLessThan(5000);
    expect(recs[0].id).toBe(before);
    const sorted = sortRecords(recs);
    const keys = sorted.map((r) => `${r.collection}:${r.recordId}`);
    expect(keys).toEqual([...keys].sort());
  });

  it('mergeBundles with 1k duplicates: dedupes to N, no duplicate keys', () => {
    const merged = mergeBundles(recs, recs.slice(0, 1000));
    expect(merged).toHaveLength(N);
    expect(new Set(merged.map((r) => `${r.collection}:${r.recordId}`)).size).toBe(N);
  });
});
