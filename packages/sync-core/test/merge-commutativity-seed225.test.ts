import { describe, it, expect } from 'vitest';
import { mergeBundles, incrementClock, compareClocks, type SyncRecord } from '../src/index';

const seed225 = (n: number) => { let s = 225; return () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s % n; }; };

const rec = (over: Partial<SyncRecord> & { recordId: string }): SyncRecord => ({
  id: `bookmarks:${over.recordId}`,
  collection: 'bookmarks',
  version: 1,
  updatedAt: 1000,
  deleted: false,
  clock: { dev1: 1 },
  ciphertext: 'x',
  ...over,
});

const recs = (devices: { dev: string; counter: number }[], rid: string, coll: SyncRecord['collection'], updatedAt: number, ct: string) =>
  devices.map(({ dev, counter }) => rec({ recordId: rid, collection: coll, clock: { [dev]: counter }, updatedAt, ciphertext: ct }));

describe('mergeBundles equivalence (seed 225)', () => {
  it('commutativity: mergeBundles(A,B) === mergeBundles(B,A) over 60 seeded groups', () => {
    const rnd = seed225(10);
    for (let g = 0; g < 60; g++) {
      const coll = (['bookmarks', 'passwords', 'history'] as const)[rnd() % 3];
      const a = recs([{ dev: 'dev1', counter: 1 + rnd() % 3 }, { dev: 'dev2', counter: rnd() % 3 }], `r${g}`, coll, 1000 + rnd() % 50, 'A');
      const b = recs([{ dev: 'dev1', counter: rnd() % 3 }, { dev: 'dev2', counter: 1 + rnd() % 3 }], `r${g}`, coll, 1000 + rnd() % 50, 'B');
      const ab = JSON.stringify(mergeBundles(a, b));
      const ba = JSON.stringify(mergeBundles(b, a));
      expect(ab, `group ${g} ${coll}`).toBe(ba);
    }
  });

  it('associativity spot: merge(A, merge(B,C)) === merge(merge(A,B), C) for passwords conflict', () => {
    const a = recs([{ dev: 'dev1', counter: 1 }], 'p1', 'passwords', 100, 'a');
    const b = recs([{ dev: 'dev2', counter: 1 }], 'p1', 'passwords', 100, 'b');
    const c = recs([{ dev: 'dev3', counter: 1 }], 'p1', 'passwords', 100, 'c');
    const left = JSON.stringify(mergeBundles(a, mergeBundles(b, c)));
    const right = JSON.stringify(mergeBundles(mergeBundles(a, b), c));
    expect(left).toBe(right);
    expect(JSON.parse(left)).toHaveLength(3); // winner + 2 conflict copies
  });

  it('clock dominance wins regardless of updatedAt; equal clocks use updatedAt then deviceId', () => {
    const dominated = rec({ recordId: 'd', clock: { dev1: 1 }, updatedAt: 9999, ciphertext: 'old' });
    const dominating = rec({ recordId: 'd', clock: { dev1: 2 }, updatedAt: 1, ciphertext: 'new' });
    expect(mergeBundles([dominated], [dominating])[0].ciphertext).toBe('new');
    const tie = mergeBundles(
      [rec({ recordId: 't', clock: { dev1: 1 }, updatedAt: 100, ciphertext: 'dev1' })],
      [rec({ recordId: 't', clock: { dev2: 1 }, updatedAt: 100, ciphertext: 'dev2' })],
    );
    expect(tie[0].ciphertext).toBe('dev2'); // lexicographically larger deviceId wins
    expect(compareClocks({ a: 1 }, { a: 1, b: 1 })).toBe('before');
    expect(compareClocks({ a: 1, b: 1 }, { a: 1 })).toBe('after');
    expect(compareClocks({ a: 1 }, { b: 1 })).toBe('concurrent');
  });

  it('idempotent: mergeBundles(m, m) === m; incrementClock does not mutate input', () => {
    const m = mergeBundles(recs([{ dev: 'dev1', counter: 1 }], 'i', 'bookmarks', 10, 'x'), recs([{ dev: 'dev2', counter: 1 }], 'i', 'bookmarks', 10, 'y'));
    expect(JSON.stringify(mergeBundles(m, m))).toBe(JSON.stringify(m));
    const base = { dev1: 1 };
    const next = incrementClock(base, 'dev1');
    expect(base).toEqual({ dev1: 1 });
    expect(next).toEqual({ dev1: 2 });
  });

  it('deleted records never dropped by merge; bookmark concurrency collapses to one', () => {
    const live = rec({ recordId: 'k', clock: { dev1: 1 }, updatedAt: 10 });
    const tomb = rec({ recordId: 'k', clock: { dev1: 1 }, updatedAt: 20, deleted: true });
    expect(mergeBundles([live], [tomb])).toHaveLength(1);
    const both = mergeBundles(
      recs([{ dev: 'dev1', counter: 1 }], 'k2', 'bookmarks', 100, 'a'),
      recs([{ dev: 'dev2', counter: 1 }], 'k2', 'bookmarks', 100, 'b'),
    );
    expect(both).toHaveLength(1); // only passwords keep conflicts
  });
});
