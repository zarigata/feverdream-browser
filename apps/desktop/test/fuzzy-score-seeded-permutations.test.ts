import { describe, it, expect } from 'vitest';
import { fuzzyScore } from '../src/shared/url';

function lcg(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s;
  };
}

describe('fuzzyScore seeded equivalent-sequence invariants', () => {
  it('seed 205: exact/prefix/middle/subsequence/miss tiers hold for all pairs', () => {
    const next = lcg(205);
    const alpha = 'abcde';
    for (let n = 0; n < 200; n++) {
      const tLen = 1 + (next() % 10);
      const text = Array.from({ length: tLen }, () => alpha[next() % 5]).join('');
      expect(fuzzyScore(text.toUpperCase(), text), `exact ${text}`).toBe(1000);
      if (tLen > 1) {
        expect(fuzzyScore(text[0], text), `prefix ${text}`).toBeCloseTo(800 - tLen * 0.1);
        // First occurrence of the 2-char window decides the tier: index 0 is
        // the prefix tier, anything later is the middle tier at that index.
        const mid = text.slice(1, 3);
        const first = text.indexOf(mid);
        expect(first).toBeGreaterThanOrEqual(0);
        expect(fuzzyScore(mid, text), `middle ${mid} in ${text}`).toBeCloseTo(
          first === 0 ? 800 - tLen * 0.1 : 600 - first - tLen * 0.1,
        );
      }
      const sub = text.split('').filter((_, i) => i % 2 === 0).join('');
      if (tLen > 1 && sub.length > 1) {
        expect(fuzzyScore(sub, text), `subsequence ${sub} in ${text}`).toBeGreaterThan(0);
        expect(fuzzyScore(sub, text)).toBeLessThan(1000);
      }
      expect(fuzzyScore('zz', text), `miss in ${text}`).toBe(0);
    }
  });

  it('equivalent queries (case/trim/permutation of filler) score identically', () => {
    const next = lcg(206);
    const alpha = 'abcde';
    for (let n = 0; n < 50; n++) {
      const text = Array.from({ length: 6 }, () => alpha[next() % 5]).join('');
      const base = fuzzyScore(text, text);
      expect(fuzzyScore(`  ${text.toUpperCase()} `, text)).toBe(base);
      expect(fuzzyScore(text, text.toUpperCase())).toBe(base);
      // Text permutation that preserves the query as subsequence keeps >0,
      // but reversing a text whose query is not a palindrome is not equivalent.
      const rev = text.split('').reverse().join('');
      expect(fuzzyScore(rev, rev)).toBe(1000);
    }
  });

  it('hand oracle: exact values pin the scoring formula', () => {
    expect(fuzzyScore('github', 'github')).toBe(1000);
    expect(fuzzyScore('git', 'github')).toBeCloseTo(800 - 6 * 0.1);
    expect(fuzzyScore('it', 'github')).toBeCloseTo(600 - 1 - 6 * 0.1);
    expect(fuzzyScore('gh', 'github')).toBeCloseTo(200 + (10 + 2) + (10 + 2) - 6 * 0.05);
    expect(fuzzyScore('xyz', 'github')).toBe(0);
    expect(fuzzyScore('  ', 'github')).toBe(0);
  });
});
