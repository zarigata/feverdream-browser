import { describe, it, expect } from 'vitest';

const rust = require('../../../native/core/index.cjs') as {
  uniqueDownloadPath: (dir: string, filename: string, existing: string[], nowMs: number) => string;
  sanitizeDownloadName: (filename: string) => string;
};

const NOW = 1_700_000_000_000;

function numbered(dir: string, base: string, ext: string, max: number): string[] {
  return [`${dir}/${base}${ext}`, ...Array.from({ length: max }, (_, i) => `${dir}/${base} (${i + 1})${ext}`)];
}

describe('Rust uniqueDownloadPath collision boundaries', () => {
  it('free name returned as-is; first collision gets (1)', () => {
    expect(rust.uniqueDownloadPath('/d', 'f.zip', [], NOW)).toBe('/d/f.zip');
    expect(rust.uniqueDownloadPath('/d', 'f.zip', ['/d/f.zip'], NOW)).toBe('/d/f (1).zip');
    expect(rust.uniqueDownloadPath('/d', 'README', ['/d/README'], NOW)).toBe('/d/README (1)');
  });

  it('999 numbered collisions resolve to (1000)', () => {
    const existing = numbered('/d', 'f', '.zip', 999); // f.zip + (1)..(999)
    expect(rust.uniqueDownloadPath('/d', 'f.zip', existing, NOW)).toBe('/d/f (1000).zip');
  });

  it('1000 numbered collisions fall back to the timestamp stamp', () => {
    const existing = numbered('/d', 'f', '.zip', 1000); // f.zip + (1)..(1000)
    expect(rust.uniqueDownloadPath('/d', 'f.zip', existing, NOW)).toBe('/d/f-1700000000000.zip');
  });

  it('timestamp fallback taken too: appends -1', () => {
    const existing = [...numbered('/d', 'f', '.zip', 1000), '/d/f-1700000000000.zip'];
    expect(rust.uniqueDownloadPath('/d', 'f.zip', existing, NOW)).toBe('/d/f-1700000000000-1.zip');
  });

  it('sanitize: separators, leading dots, empty and NUL', () => {
    expect(rust.sanitizeDownloadName('../evil.zip')).toBe('_evil.zip');
    expect(rust.sanitizeDownloadName('...hidden.zip')).toBe('hidden.zip');
    expect(rust.sanitizeDownloadName('a\\b.zip')).toBe('a_b.zip');
    expect(rust.sanitizeDownloadName('')).toBe('download');
    expect(rust.sanitizeDownloadName('   ')).toBe('download');
    expect(rust.sanitizeDownloadName('a\0b.zip')).toBe('ab.zip');
  });
});
