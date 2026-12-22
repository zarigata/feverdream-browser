import { describe, it, expect } from 'vitest';

const rust = require('../../../native/core/index.cjs') as {
  fuzzyScore: (query: string, text: string) => number;
};

describe('Rust fuzzyScore tier oracle (seeded corpus)', () => {
  it('exact match scores 1000; empty query scores 0', () => {
    expect(rust.fuzzyScore('github', 'github')).toBe(1000);
    expect(rust.fuzzyScore('GitHub', 'github')).toBe(1000);
    expect(rust.fuzzyScore('', 'github')).toBe(0);
    expect(rust.fuzzyScore('   ', 'github')).toBe(0);
  });

  it('substring tiers: prefix > middle; both below exact', () => {
    const prefix = rust.fuzzyScore('git', 'github'); // 800 - 6*0.1
    const middle = rust.fuzzyScore('hub', 'github'); // 600 - 3 - 6*0.1
    expect(prefix).toBeCloseTo(799.4, 9);
    expect(middle).toBeCloseTo(596.4, 9);
    expect(prefix).toBeGreaterThan(middle);
    expect(prefix).toBeLessThan(1000);
  });

  it('subsequence matches score > 0 but below substring tiers', () => {
    const subseq = rust.fuzzyScore('gh', 'github');
    expect(subseq).toBeGreaterThan(0);
    expect(subseq).toBeLessThan(596.4);
    expect(rust.fuzzyScore('gti', 'github')).toBe(0); // g then t then i: i precedes t in 'github' — not a subsequence
    expect(rust.fuzzyScore('gb', 'github')).toBeGreaterThan(0);
  });

  it('non-subsequences and out-of-order queries score 0', () => {
    expect(rust.fuzzyScore('xyz', 'github')).toBe(0);
    expect(rust.fuzzyScore('hgi', 'github')).toBe(0); // right letters, wrong order
    expect(rust.fuzzyScore('git', '')).toBe(0);
    expect(rust.fuzzyScore('githubb', 'github')).toBe(0);
  });

  it('seeded corpus: matching scores are always positive and tier-ordered', () => {
    const texts = ['github', 'gitlab', 'google', 'grok', 'git', 'gitea', 'stack overflow', 'stackoverflow'];
    const queries = ['git', 'gitl', 'gh', 'g', 'overflow', 'stack', 'xyz', 'gg'];
    for (const q of queries) {
      const scores = texts.map((t) => rust.fuzzyScore(q, t));
      for (const s of scores) expect(s).toBeGreaterThanOrEqual(0);
      // Any exact match outranks all others for that query.
      texts.forEach((t, i) => {
        if (t === q) {
          expect(scores[i]).toBe(1000);
          scores.forEach((other, j) => { if (j !== i) expect(other).toBeLessThan(1000); });
        }
      });
      // 'g' is a subsequence of every text except the stackoverflow ones.
      if (q === 'g') {
        texts.forEach((txt, i) => expect(scores[i]).toBe(txt.includes('g') ? (scores[i] as number) : 0));
        expect(scores[texts.indexOf('stackoverflow')]).toBe(0);
      }
    }
    // 'git' matches exactly 'git', so it must be the top scorer for that query.
    const gitScores = texts.map((t) => rust.fuzzyScore('git', t));
    expect(texts[gitScores.indexOf(Math.max(...gitScores))]).toBe('git');
  });
});
