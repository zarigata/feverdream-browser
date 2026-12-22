import { describe, it, expect } from 'vitest';
import { mergeBundles, filterByCollection, sortRecords, type SyncRecord } from '../src/index';

const rec = (i: number, device: string, counter: number): SyncRecord => ({
  id: `bookmarks:r${i}`, collection: 'bookmarks', recordId: `r${i}`, version: 1,
  updatedAt: 1000 + i, deleted: false, clock: { [device]: counter }, ciphertext: `ct-${device}-${i}`,
});

describe('sync-core perf baseline 264 (post v241 dominance fix)', () => {
  it('mergeBundles 10k local + 10k remote concurrent completes fast, dedupes, commutes', () => {
    const local = Array.from({ length: 10_000 }, (_, i) => rec(i, 'A', i + 1));
    const remote = Array.from({ length: 10_000 }, (_, i) => rec(i, 'B', i + 1));
    const t0 = performance.now();
    const merged = mergeBundles(local, remote);
    const elapsed = performance.now() - t0;
    expect(merged).toHaveLength(10_000); // non-passwords: exactly one winner per key
    expect(elapsed).toBeLessThan(2000);
    const reverse = mergeBundles(remote, local);
    expect(JSON.stringify(reverse)).toBe(JSON.stringify(merged));
  });

  it('mergeBundles passwords 10k: winner + conflict copy each, still fast', () => {
    const local = Array.from({ length: 10_000 }, (_, i) => ({ ...rec(i, 'A', i + 1), collection: 'passwords' as const, id: `passwords:r${i}` }));
    const remote = Array.from({ length: 10_000 }, (_, i) => ({ ...rec(i, 'B', i + 1), collection: 'passwords' as const, id: `passwords:r${i}` }));
    const t0 = performance.now();
    const merged = mergeBundles(local, remote);
    const elapsed = performance.now() - t0;
    expect(merged).toHaveLength(20_000);
    expect(elapsed).toBeLessThan(2000);
  });

  it('filterByCollection/sortRecords 10k regression check vs v240 baseline', () => {
    const records = Array.from({ length: 10_000 }, (_, i) => rec(i, 'A', i + 1));
    const t0 = performance.now();
    for (let k = 0; k < 100; k++) filterByCollection(records, 'bookmarks');
    const filterMs = performance.now() - t0;
    expect(filterMs).toBeLessThan(1000);
    const t1 = performance.now();
    for (let k = 0; k < 100; k++) sortRecords(records);
    const sortMs = performance.now() - t1;
    expect(sortMs).toBeLessThan(5000);
  });
});
