import { describe, it, expect } from 'vitest';
import { mergeBundles, type SyncRecord } from '../src/index';

let seed = 281;
const rnd = (n: number) => { seed = (seed * 1664525 + 1013904223) >>> 0; return Math.floor(seed / 2 ** 32 * n); };

const rec = (recordId: string, collection: string, clock: Record<string, number>, updatedAt: number, deleted: boolean, ciphertext: string): SyncRecord => ({
  id: `${collection}:${recordId}`, collection, recordId, version: 1, updatedAt, deleted, clock, ciphertext,
});

describe('merge revisit seed 281 (v241 dominance fix, combined edges)', () => {
  it('passwords with tombstones: deleted concurrent never conflict-copied, live/live keep both', () => {
    const dead = mergeBundles(
      [rec('p1', 'passwords', { a: 1 }, 10, true, 'A')],
      [rec('p1', 'passwords', { b: 1 }, 20, false, 'B')],
    );
    expect(dead).toHaveLength(1);
    expect(dead[0].updatedAt).toBe(20);
    const both = mergeBundles(
      [rec('p1', 'passwords', { a: 1 }, 10, true, 'A')],
      [rec('p1', 'passwords', { b: 1 }, 20, true, 'B')],
    );
    expect(both).toHaveLength(1);
    expect(both[0].deleted).toBe(true);
  });

  it('seed-281 LCG: 100 groups, 1-3 revisions per side, tombstones + duplicates commute + idempotent', () => {
    for (let g = 0; g < 100; g++) {
      const coll = (['passwords', 'bookmarks', 'history'] as const)[rnd(3)];
      const mkSide = (dev: string) => {
        const out: SyncRecord[] = [];
        const n = 1 + rnd(3);
        for (let k = 0; k < n; k++) {
          out.push(rec(`r${g}`, coll, { [dev]: 1 + rnd(4), shared: rnd(3) }, 1000 + rnd(50), rnd(8) === 0, dev));
        }
        return out;
      };
      const a = mkSide('devA');
      const b = mkSide('devB');
      const ab = JSON.stringify(mergeBundles(a, b));
      expect(JSON.stringify(mergeBundles(b, a)), `group ${g}`).toBe(ab);
      expect(JSON.stringify(mergeBundles(mergeBundles(a, b), mergeBundles(a, b))), `idempotent ${g}`).toBe(ab);
      // Non-passwords: exactly one winner per key.
      if (coll !== 'passwords') expect(JSON.parse(ab)).toHaveLength(1);
    }
  });

  it('conflict copies never re-copy: merge(merged, merged) adds no -conflict-...-conflict- chains', () => {
    const a = [rec('p1', 'passwords', { a: 1 }, 10, false, 'A')];
    const b = [rec('p1', 'passwords', { b: 1 }, 20, false, 'B')];
    const merged = mergeBundles(a, b);
    const again = mergeBundles(merged, merged);
    expect(again).toEqual(merged);
    expect(again.some((r) => r.recordId.includes('-conflict-') && r.recordId.split('-conflict-').length > 2)).toBe(false);
  });
});
