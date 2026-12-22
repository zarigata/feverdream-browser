import { describe, it, expect } from 'vitest';
import { countRules, declaresOversize } from '../src/main/filters';

function lcg(seed: number) {
  let s = BigInt(seed);
  return () => {
    s = (s * 6364136223846793005n + 1442695040888963407n) & 0xffffffffffffffffn;
    return Number(s >> 33n);
  };
}

describe('countRules seed-213 permutation invariance (Rust filters.rs parity)', () => {
  it('shuffling generated lines preserves count and whitespace padding is neutral', () => {
    const next = lcg(213);
    const lines: string[] = [];
    for (let i = 0; i < 60; i++) {
      lines.push([`||host${i}.example^`, `! comment ${i}`, '[Adblock Plus 2.0]', '', `@@||allowed${i}.example^`][next() % 5]);
    }
    const expected = countRules(lines.join('\n'));
    const shuffled = [...lines];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = next() % (i + 1);
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    expect(countRules(shuffled.join('\n'))).toBe(expected);
    expect(countRules(lines.map((l) => `  ${l}  `).join('\n'))).toBe(expected);
    expect(expected).toBe(lines.filter((l) => { const t = l.trim(); return t && !t.startsWith('!') && !t.startsWith('['); }).length);
  });

  it('CRLF / CR-only handling matches Rust lines() semantics', () => {
    expect(countRules('||a^\r\n||b^\r\n')).toBe(2);
    expect(countRules('||a^\r||b^\r')).toBe(1); // lone CR does not split
    expect(countRules('! c\r\n\r\n[meta]\r\n||a^\r\n')).toBe(1);
  });

  it('declaresOversize -1/0/+1 around 25MiB cap', () => {
    expect(declaresOversize({ get: () => '26214399' })).toBe(false);
    expect(declaresOversize({ get: () => '26214400' })).toBe(false);
    expect(declaresOversize({ get: () => '26214401' })).toBe(true);
    expect(declaresOversize({ get: () => '26214400.5' })).toBe(true);
    expect(declaresOversize({ get: () => 'Infinity' })).toBe(false);
    expect(declaresOversize({ get: () => null })).toBe(false);
    expect(declaresOversize(undefined)).toBe(false);
  });
});
