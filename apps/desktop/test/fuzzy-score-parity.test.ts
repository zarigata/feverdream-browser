import { describe, it, expect } from 'vitest';
import { fuzzyScore } from '../src/shared/url';

const rust = require('../../../native/core/index.cjs') as {
  fuzzyScore: (q: string, t: string) => number;
};

function rng(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('fuzzyScore parity (seeded BMP corpus)', () => {
  it('agrees on exact, prefix, substring, subsequence and miss cases', () => {
    const cases: Array<[string, string]> = [
      ['github', 'github'], ['git', 'github'], ['hub', 'github'], ['gh', 'github'],
      ['xyz', 'github'], ['', 'github'], ['  ', 'github'], [' git ', 'github'],
      ['GIT', 'GitHub'], ['g', 'github'], ['github', 'git'], ['a', 'a'],
      ['ab', 'aab'], ['aa', 'aba'], ['z', 'github'],
    ];
    for (const [q, t] of cases) {
      expect(rust.fuzzyScore(q, t), `${q} ~ ${t}`).toBeCloseTo(fuzzyScore(q, t), 9);
    }
  });

  it('agrees on 500 seeded random pairs over a small alphabet', () => {
    const rand = rng(2026);
    const alphabet = 'abcde ';
    const make = (n: number) => Array.from({ length: n }, () => alphabet[Math.floor(rand() * alphabet.length)]).join('');
    for (let i = 0; i < 500; i++) {
      const q = make(1 + Math.floor(rand() * 4));
      const t = make(1 + Math.floor(rand() * 10));
      expect(rust.fuzzyScore(q, t), `${JSON.stringify(q)} ~ ${JSON.stringify(t)}`).toBeCloseTo(fuzzyScore(q, t), 9);
    }
  });

  it('agrees on word-like inputs from a small vocabulary', () => {
    const words = ['github', 'google', 'grok', 'feve', 'browser', 'rust', 'node', 'npm', 'search', 'settings'];
    for (const q of words) {
      for (const t of words) {
        expect(rust.fuzzyScore(q, t), `${q} ~ ${t}`).toBeCloseTo(fuzzyScore(q, t), 9);
      }
    }
  });

  it('documented divergence: non-BMP characters differ (UTF-16 units vs chars)', () => {
    // TS measures t.length in UTF-16 code units; Rust measures chars.
    // This is a known, documented difference (scoring.rs header) — assert
    // only that both return a positive exact-match score for the emoji
    // itself and do not crash.
    expect(fuzzyScore('😀', '😀')).toBe(1000);
    expect(rust.fuzzyScore('😀', '😀')).toBe(1000);
  });
});
