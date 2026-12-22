import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { countRules } from '../src/main/filters';

const require = createRequire(import.meta.url);
let native: { countRules: (text: string) => number } | null = null;
try {
  native = require('../../../native/core/index.cjs');
} catch {
  native = null;
}

const describeNative = native ? describe : describe.skip;

function rng(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const LINES = [
  '||ads.example.com^', '||tracker.example.net^$third-party', '@@||example.com^',
  '! comment', '  ! indented comment', '[Adblock Plus 2.0]', '  [Header]  ',
  '', '   ', '\t', '##.ad-banner', 'example.com##.popup',
  ' ', // NBSP-only line (trim behavior differs by engine?)
  '||uni-€.example^',
];

describeNative('countRules: Rust vs TS over equivalent generated lists (seed 99)', () => {
  it('agrees on 200 seeded lists with mixed line endings', () => {
    const rand = rng(99);
    const endings = ['\n', '\r\n', '\r', '\n\n', '\r\n\r\n'];
    const mismatches: Array<{ text: string; ts: number; rust: number }> = [];
    for (let i = 0; i < 200; i++) {
      const nLines = Math.floor(rand() * 12);
      const parts: string[] = [];
      for (let j = 0; j < nLines; j++) {
        parts.push(LINES[Math.floor(rand() * LINES.length)]);
      }
      const text = parts.join(endings[Math.floor(rand() * endings.length)]);
      const ts = countRules(text);
      const rs = native!.countRules(text);
      if (ts !== rs) mismatches.push({ text, ts, rust: rs });
    }
    expect(mismatches, JSON.stringify(mismatches.slice(0, 5))).toEqual([]);
  });

  it('agrees on hand-picked boundary inputs', () => {
    const cases: Array<[string, number]> = [
      ['', 0],
      ['\n', 0],
      ['||a^', 1],
      ['||a^\n', 1],
      ['||a^\n\n', 1],
      ['!only comment', 0],
      ['[Header]', 0],
      ['||a^\r||b^', 1], // lone CR: neither engine splits (Rust lines() only on \n)
      ['||a^\r\n||b^', 2],
      ['  ||a^  ', 1],
    ];
    for (const [text, expectCount] of cases) {
      expect(countRules(text), `TS ${JSON.stringify(text)}`).toBe(expectCount);
      expect(native!.countRules(text), `Rust ${JSON.stringify(text)}`).toBe(expectCount);
    }
  });

  it('is idempotent: counting twice gives the same result', () => {
    const text = '[Adblock Plus 2.0]\n! comment\n||ads.example^$\n##.banner\n';
    expect(countRules(text)).toBe(countRules(text));
    expect(native!.countRules(text)).toBe(native!.countRules(text));
  });
});
