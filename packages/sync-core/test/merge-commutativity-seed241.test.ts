import { describe, it, expect } from 'vitest';
import { mergeBundles, type SyncRecord } from '../src/index';

const rec = (over: Partial<SyncRecord> & { recordId: string }): SyncRecord => ({
  id: `bookmarks:${over.recordId}`, collection: 'bookmarks', version: 1, updatedAt: 1000, deleted: false,
  clock: { dev1: 1 }, ciphertext: 'x', ...over,
});

describe('mergeBundles seed 241: pairwise-concurrent dominance', () => {
  it('group 6 repro: all clocks pairwise concurrent → commutativity', () => {
    const a = [rec({ recordId: 'r6', collection: 'history', clock: { dev1: 1 }, updatedAt: 1006, ciphertext: 'A' }),
                rec({ recordId: 'r6', collection: 'history', clock: { dev2: 2 }, updatedAt: 1006, ciphertext: 'A' })];
    const b = [rec({ recordId: 'r6', collection: 'history', clock: { dev1: 2 }, updatedAt: 1008, ciphertext: 'B' }),
                rec({ recordId: 'r6', collection: 'history', clock: { dev2: 1 }, updatedAt: 1008, ciphertext: 'B' })];
    expect(JSON.stringify(mergeBundles(a, b))).toBe(JSON.stringify(mergeBundles(b, a)));
    expect(mergeBundles(a, b)).toHaveLength(1);
    expect(mergeBundles(a, b)[0].updatedAt).toBe(1008);
  });

  it('seed-241 LCG, 80 groups, two revisions per device, all collections', () => {
    let s = 241;
    const rnd = (n: number) => { s = (s * 1103515245 + 12345) >>> 0; return s % n; };
    for (let g = 0; g < 80; g++) {
      const coll = (['bookmarks', 'passwords', 'history'] as const)[rnd(3)];
      const mk = (dev: string, c1: number, c2: number, ts: number, ct: string) => [
        rec({ recordId: `r${g}`, collection: coll, clock: { [dev]: c1, other: rnd(3) }, updatedAt: ts, ciphertext: ct }),
        rec({ recordId: `r${g}`, collection: coll, clock: { [dev]: c2, other: rnd(3) }, updatedAt: ts + 1, ciphertext: ct }),
      ];
      const a = mk('devA', 1 + rnd(3), 4 + rnd(3), 1000 + rnd(50), 'A');
      const b = mk('devB', 1 + rnd(3), 4 + rnd(3), 1000 + rnd(50), 'B');
      const ab = JSON.stringify(mergeBundles(a, b));
      expect(JSON.stringify(mergeBundles(b, a)), `group ${g}`).toBe(ab);
      expect(JSON.stringify(mergeBundles(mergeBundles(a, b), mergeBundles(a, b))), `idempotent ${g}`).toBe(ab);
    }
  });
});
