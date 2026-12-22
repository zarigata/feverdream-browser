import { describe, it, expect } from 'vitest';

const rust = require('../../../native/core/index.cjs') as {
  sanitizeDownloadName: (s: string) => string;
  uniqueDownloadPath: (dir: string, filename: string, existing: string[], nowMs: number) => string;
};

describe('sanitizeDownloadName parity with TS replace-chain', () => {
  it('neutralizes separators, NULs, whitespace, leading dots', () => {
    const cases: Array<[string, string]> = [
      ['../evil.zip', '_evil.zip'], ['...hidden.zip', 'hidden.zip'],
      ['a\\b.zip', 'a_b.zip'], ['', 'download'], ['   ', 'download'],
      ['  f.zip  ', 'f.zip'], ['a\0b.zip', 'ab.zip'], ['.zip', 'zip'],
      ['..', 'download'], ['f.tar.gz', 'f.tar.gz'], ['/abs/path', '_abs_path'],
    ];
    for (const [input, expected] of cases) {
      expect(rust.sanitizeDownloadName(input), JSON.stringify(input)).toBe(expected);
    }
  });
});

describe('uniqueDownloadPath collision boundaries', () => {
  it('returns free name as-is; first collision is (1)', () => {
    expect(rust.uniqueDownloadPath('/d', 'f.zip', [], 0)).toBe('/d/f.zip');
    expect(rust.uniqueDownloadPath('/d', 'f.zip', ['/d/f.zip'], 0)).toBe('/d/f (1).zip');
  });

  it('boundary: 999 existing variants -> (1000); 1000 variants -> timestamp fallback', () => {
    const existing999 = ['/d/f.zip', ...Array.from({ length: 999 }, (_, i) => `/d/f (${i + 1}).zip`)];
    expect(rust.uniqueDownloadPath('/d', 'f.zip', existing999, 1_700_000_000_000)).toBe('/d/f (1000).zip');
    const existing1000 = ['/d/f.zip', ...Array.from({ length: 1000 }, (_, i) => `/d/f (${i + 1}).zip`)];
    expect(rust.uniqueDownloadPath('/d', 'f.zip', existing1000, 1_700_000_000_000)).toBe('/d/f-1700000000000.zip');
  });

  it('timestamp fallback suffix -1 when the stamped name also exists', () => {
    const existing = ['/d/f.zip', ...Array.from({ length: 1000 }, (_, i) => `/d/f (${i + 1}).zip`), '/d/f-1700000000000.zip'];
    expect(rust.uniqueDownloadPath('/d', 'f.zip', existing, 1_700_000_000_000)).toBe('/d/f-1700000000000-1.zip');
  });

  it('extension handling: extensionless, multi-dot, dot-only sanitized names', () => {
    expect(rust.uniqueDownloadPath('/d', 'README', ['/d/README'], 0)).toBe('/d/README (1)');
    expect(rust.uniqueDownloadPath('/d', 'a.tar.gz', ['/d/a.tar.gz'], 0)).toBe('/d/a.tar (1).gz');
    expect(rust.uniqueDownloadPath('/d', '...hidden', ['/d/hidden'], 0)).toBe('/d/hidden (1)');
    expect(rust.uniqueDownloadPath('/d', '', [], 0)).toBe('/d/download');
  });

  it('exists check uses full joined paths (dir prefix matters)', () => {
    // Bare filename in the set must not collide with the joined path.
    expect(rust.uniqueDownloadPath('/d', 'f.zip', ['f.zip'], 0)).toBe('/d/f.zip');
    expect(rust.uniqueDownloadPath('/other', 'f.zip', ['/d/f.zip'], 0)).toBe('/other/f.zip');
  });
});
