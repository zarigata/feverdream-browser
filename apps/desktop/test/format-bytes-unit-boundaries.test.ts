import { describe, it, expect } from 'vitest';
import { formatBytes } from '../src/shared/url';

const units = ['B', 'KB', 'MB', 'GB', 'TB'];

/** Independent oracle: exact BigInt-free reasoning on the displayed number. */
function oracle(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  for (let i = 0; i < units.length; i++) {
    const shown = bytes / 1024 ** i;
    const text = shown.toFixed(i === 0 ? 0 : 1);
    if (Number(text) < 1024 || i === units.length - 1) return `${text} ${units[i]}`;
  }
  throw new Error('unreachable');
}

describe('formatBytes unit boundaries', () => {
  it('values just below a unit boundary promote instead of showing 1024.0', () => {
    expect(formatBytes(1023)).toBe('1023 B');
    expect(formatBytes(1023.6)).toBe('1.0 KB');
    expect(formatBytes(1024)).toBe('1.0 KB');
    expect(formatBytes(1048575)).toBe('1.0 MB');
    expect(formatBytes(1048576)).toBe('1.0 MB');
    expect(formatBytes(1024 ** 3 - 1)).toBe('1.0 GB');
    expect(formatBytes(1024 ** 4 - 1)).toBe('1.0 TB');
  });

  it('sub-byte and invalid inputs never produce an undefined unit', () => {
    expect(formatBytes(0.5)).toBe('1 B');
    expect(formatBytes(0.4)).toBe('0 B');
    expect(formatBytes(1e-300)).toBe('0 B');
    for (const v of [0, -1, NaN, Infinity, -Infinity]) expect(formatBytes(v)).toBe('0 B');
  });

  it('TB stays the top unit for huge values', () => {
    expect(formatBytes(1024 ** 5)).toBe('1024.0 TB');
    expect(formatBytes(1024 ** 6)).toBe('1048576.0 TB');
  });

  it('matches the oracle at every boundary -1/0/+1 and on seeded values, never shows 1024.0 below TB', () => {
    let s = 26;
    const rnd = () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const cases: number[] = [];
    for (let e = 1; e <= 4; e++) for (const d of [-1, 0, 1, -52, -51, 51]) cases.push(1024 ** e + d * 1024 ** (e - 1) / 1024);
    for (let k = 0; k < 2000; k++) cases.push(Math.floor(1024 ** (rnd() * 4.5)));
    for (const b of cases) {
      const out = formatBytes(b);
      expect(out, String(b)).toBe(oracle(b));
      expect(out, String(b)).not.toMatch(/^1024(\.0)? (B|KB|MB|GB)$/);
    }
  });
});
