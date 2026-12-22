import { describe, it, expect, vi } from 'vitest';

// Boundary probe (variation 115): shared/url formatBytes picks the unit after rounding,
// but the renderer's own copy (Downloads page, download panel) showed "1024.0 KB" for
// 1048575 bytes, and the same just below 1 GB and 1 TB.
vi.stubGlobal('window', { feverdream: {} });
const fdPath = '../src/renderer/lib/fd';
const { formatBytes } = (await import(/* @vite-ignore */ fdPath)) as { formatBytes: (b: number) => string };

const U = ['B', 'KB', 'MB', 'GB', 'TB'];
const oracle = (b: number) => {
  if (b <= 0) return '0 B';
  if (b < 1024) return `${b} B`;
  let i = 1;
  while (i < 4 && Math.round((b / 1024 ** i) * 10) / 10 >= 1024) i++;
  return `${(Math.round((b / 1024 ** i) * 10) / 10).toFixed(1)} ${U[i]}`;
};

describe('renderer formatBytes at unit thresholds', () => {
  for (let i = 1; i <= 4; i++) {
    const p = 1024 ** i;
    it.each([p - 1, p, p + 1, Math.floor((p * 1023.95) / 1024)])(`1024^${i} neighbour %i`, (b) => {
      expect(formatBytes(b)).toBe(oracle(b));
    });
  }
  it('never shows 1024.0 of a smaller unit', () => {
    for (const b of [1048575, 1073741823, 1099511627775]) expect(formatBytes(b)).not.toMatch(/^1024\.0 /);
  });
});
