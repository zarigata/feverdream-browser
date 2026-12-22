import { describe, it, expect } from 'vitest';
import {
  cloneClock, compareClocks, dominates, mergeClocks, bumpClock,
  incrementClock, setClockCounter, serializeClock, parseClock,
  type VersionVector,
} from '../src/index.js';

function rng(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DEVICES = ['A', 'B', 'C', 'D'];

function randomClock(rand: () => number): VersionVector {
  const out: VersionVector = {};
  for (const d of DEVICES) {
    if (rand() < 0.7) out[d] = 1 + Math.floor(rand() * 5);
  }
  return out;
}

const inverse = (r: ReturnType<typeof compareClocks>) =>
  r === 'after' ? 'before' : r === 'before' ? 'after' : r;

describe('version-vector invariants (seeded)', () => {
  it('mergeClocks is commutative and idempotent', () => {
    const rand = rng(1234);
    for (let i = 0; i < 200; i++) {
      const a = randomClock(rand);
      const b = randomClock(rand);
      expect(mergeClocks(a, b)).toEqual(mergeClocks(b, a));
      expect(mergeClocks(a, a)).toEqual(cloneClock(a));
    }
  });

  it('mergeClocks is associative', () => {
    const rand = rng(5678);
    for (let i = 0; i < 100; i++) {
      const a = randomClock(rand);
      const b = randomClock(rand);
      const c = randomClock(rand);
      expect(mergeClocks(mergeClocks(a, b), c)).toEqual(mergeClocks(a, mergeClocks(b, c)));
    }
  });

  it('compareClocks is reflexive and antisymmetric; dominates agrees', () => {
    const rand = rng(9012);
    for (let i = 0; i < 200; i++) {
      const a = randomClock(rand);
      const b = randomClock(rand);
      expect(compareClocks(a, a)).toBe('equal');
      expect(compareClocks(a, b)).toBe(inverse(compareClocks(b, a)));
      expect(dominates(a, b)).toBe(compareClocks(a, b) === 'after' || compareClocks(a, b) === 'equal');
      // If a dominates b, merging cannot change a.
      if (dominates(a, b)) expect(mergeClocks(a, b)).toEqual(cloneClock(a));
    }
  });

  it('bump/increment sequences are order-independent across devices', () => {
    // Two equivalent event sequences: A,A,B vs B,A,A — same final vector.
    const seq1 = incrementClock(incrementClock(incrementClock({}, 'A'), 'A'), 'B');
    const seq2 = incrementClock(incrementClock(incrementClock({}, 'B'), 'A'), 'A');
    expect(seq1).toEqual({ A: 2, B: 1 });
    expect(seq2).toEqual(seq1);
    // Interleaved seeded sequences with same per-device counts converge.
    const rand = rng(3456);
    const counts: Record<string, number> = {};
    const events: string[] = [];
    for (let i = 0; i < 40; i++) {
      const d = DEVICES[Math.floor(rand() * DEVICES.length)];
      events.push(d);
      counts[d] = (counts[d] ?? 0) + 1;
    }
    const apply = (evs: string[]) => evs.reduce<VersionVector>((c, d) => incrementClock(c, d), {});
    const shuffled = [...events].sort(() => rand() - 0.5);
    expect(apply(shuffled)).toEqual(counts);
    expect(apply(events)).toEqual(counts);
  });

  it('cloneClock filters non-positive / non-finite / floors fractions', () => {
    expect(cloneClock({ A: 0, B: -1, C: 2.9, D: NaN, E: Infinity, F: '3' as unknown as number, G: 1 })).toEqual({ C: 2, G: 1 });
    expect(cloneClock(null)).toEqual({});
    expect(cloneClock(undefined)).toEqual({});
  });

  it('bumpClock clamps amount to at least 1 and floors', () => {
    expect(bumpClock({}, 'A', 0)).toEqual({ A: 1 });
    expect(bumpClock({}, 'A', -5)).toEqual({ A: 1 });
    expect(bumpClock({ A: 3 }, 'A', 2.9)).toEqual({ A: 5 });
  });

  it('setClockCounter only raises, never lowers', () => {
    expect(setClockCounter({ A: 5 }, 'A', 3)).toEqual({ A: 5 });
    expect(setClockCounter({ A: 5 }, 'A', 9)).toEqual({ A: 9 });
    expect(setClockCounter({ A: 5 }, 'A', 9.8)).toEqual({ A: 9 });
    expect(setClockCounter({}, 'A', -2)).toEqual({ A: 0 });
  });

  it('serializeClock is canonical and round-trips through parseClock', () => {
    expect(serializeClock({ B: 2, A: 1 })).toBe('{"A":1,"B":2}');
    expect(serializeClock({ A: 0, B: 2 })).toBe('{"B":2}');
    const rand = rng(7890);
    for (let i = 0; i < 50; i++) {
      const c = randomClock(rand);
      expect(parseClock(serializeClock(c))).toEqual(cloneClock(c));
    }
  });

  it('parseClock tolerates bad input', () => {
    expect(parseClock('not json')).toEqual({});
    expect(parseClock('')).toEqual({});
    expect(parseClock(null)).toEqual({});
    expect(parseClock('{"A":-1,"B":2.7}')).toEqual({ B: 2 });
  });
});
