import { describe, it, expect } from 'vitest';
import { mergeBundles, compareClocks, type SyncRecord } from '../src/index';

const rec = (recordId: string, collection: string, clock: Record<string, number>, updatedAt: number, ciphertext: string): SyncRecord => ({
  id: `${collection}:${recordId}`, collection, recordId, version: 1, updatedAt, deleted: false, clock, ciphertext,
});

// LCG seed 274, high-bit sampling (avoids low-bit bias seen in seed 244)
let seed = 274;
const rnd = (n: number) => { seed = (seed * 1664525 + 1013904223) >>> 0; return Math.floor(seed / 2 ** 32 * n); };

describe('mergeBundles permutation seed 274', () => {
  it('three-bundle merge is order-independent (all 6 permutations equal)', () => {
    const a = [rec('r1', 'bookmarks', { devA: 2 }, 100, 'A'), rec('r2', 'bookmarks', { devA: 1 }, 100, 'A')];
    const b = [rec('r1', 'bookmarks', { devB: 1 }, 101, 'B'), rec('r2', 'bookmarks', { devB: 3 }, 101, 'B')];
    const c = [rec('r1', 'bookmarks', { devC: 1, devA: 2 }, 102, 'C'), rec('r2', 'bookmarks', { devC: 2 }, 102, 'C')];
    const perms = [[a, b, c], [a, c, b], [b, a, c], [b, c, a], [c, a, b], [c, b, a]];
    const results = perms.map(([x, y, z]) => JSON.stringify(mergeBundles(mergeBundles(x, y), z)));
    expect(new Set(results).size).toBe(1);
  });

  it('seed-274 LCG: 60 groups, random device-counters, merge commutes + idempotent', () => {
    for (let g = 0; g < 60; g++) {
      const coll = (['bookmarks', 'history', 'passwords'] as const)[rnd(3)];
      const mk = (dev: string) => rec(`r${g}`, coll, { [dev]: 1 + rnd(4), other: rnd(4) }, 1000 + rnd(50), dev);
      const a = [mk('devA'), mk('devA')];
      const b = [mk('devB'), mk('devB')];
      const ab = JSON.stringify(mergeBundles(a, b));
      expect(JSON.stringify(mergeBundles(b, a)), `group ${g}`).toBe(ab);
      expect(JSON.stringify(mergeBundles(mergeBundles(a, b), mergeBundles(a, b))), `idempotent ${g}`).toBe(ab);
    }
  });

  it('compareClocks trichotomy: antisymmetry + dominance cases', () => {
    expect(compareClocks({ a: 2 }, { a: 1 })).toBe('after');
    expect(compareClocks({ a: 1 }, { a: 2 })).toBe('before');
    expect(compareClocks({ a: 1 }, { a: 1 })).toBe('equal');
    expect(compareClocks({ a: 1 }, { b: 1 })).toBe('concurrent');
    expect(compareClocks({ a: 2, b: 1 }, { a: 1, b: 1 })).toBe('after');
    expect(compareClocks({ a: 2 }, { a: 2, b: 1 })).toBe('before');
    expect(compareClocks({}, {})).toBe('equal');
    expect(compareClocks({}, { a: 1 })).toBe('before');
  });
});
