import { describe, it, expect } from 'vitest';

const rust = require('../../../native/core/index.cjs') as {
  normalizeEntryName: (s: string) => string;
  isSafeRelPath: (s: string) => boolean;
  isSafeThemeValue: (s: string) => boolean;
  isValidModId: (s: string) => boolean;
  isValidModVersion: (s: string) => boolean;
  isValidThemeKey: (s: string) => boolean;
};

// Independent oracles transcribed from apps/desktop/src/main/mods.ts.
const ID_RE = /^[a-z0-9][a-z0-9-]{1,40}$/;
const VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const THEME_KEY_RE = /^--fd-[a-z0-9-]+$/;
const THEME_VALUE_BAD = /[;{}<>\\]|url\s*\(|expression\s*\(|javascript:|@import|\/\*|\*\/|[\u0000-\u001f\u007f]/i;
const isSafeThemeValueTs = (v: string) => typeof v === 'string' && v.length > 0 && v.length <= 200 && !THEME_VALUE_BAD.test(v);
const isSafeRelPathTs = (rel: string) =>
  !!rel && !rel.includes('\0') && !rel.startsWith('/') && !rel.startsWith('\\') &&
  !/^[a-zA-Z]:/.test(rel) &&
  !rel.replace(/\\/g, '/').split('/').some((p) => p === '..' || p === '.' || p === '');

function rng(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('mods validators parity (seeded corpus + boundaries)', () => {
  it('isValidModId agrees at length boundaries 0,1,2,41,42 and charset rules', () => {
    const cases = ['', 'a', 'ab', 'a'.repeat(41), 'a'.repeat(42), '0abc', '-abc', 'Abc', 'a_b', 'a b', 'a--b', '9'];
    for (const id of cases) expect(rust.isValidModId(id), id).toBe(ID_RE.test(id));
    const rand = rng(111);
    const alphabet = 'abcxyz019-_. ';
    for (let i = 0; i < 200; i++) {
      const id = Array.from({ length: Math.floor(rand() * 45) }, () => alphabet[Math.floor(rand() * alphabet.length)]).join('');
      expect(rust.isValidModId(id), id).toBe(ID_RE.test(id));
    }
  });

  it('isValidModVersion agrees on semver-ish corpus', () => {
    const cases = ['1.2.3', '0.0.0', '10.20.30', '1.2', '1.2.3.4', 'v1.2.3', '1.2.3-', '1.2.3+', '1.2.3-alpha',
      '1.2.3-alpha.1+build.5', '1.2.3+build-alpha', '1.2.3--alpha', '1.2.3_alpha', '1.2.x', '1..3', '', '1.2.3-alpha+',
      '1.2.3++build', '01.2.3'];
    for (const v of cases) expect(rust.isValidModVersion(v), v).toBe(VERSION_RE.test(v));
  });

  it('isValidThemeKey agrees on prefix/casing/charset', () => {
    const cases = ['--fd-accent', '--fd-', '--fd-A', '--fd-a_b', '--fd-1', '--FD-accent', 'fd-accent', '--fd-a--b', '--fd-a.', '--fd-'];
    for (const k of cases) expect(rust.isValidThemeKey(k), k).toBe(THEME_KEY_RE.test(k));
  });

  it('isSafeThemeValue agrees incl. whitespace-padded url(/expression( bypasses', () => {
    const cases = ['#ff5d8f', 'rgba(0, 0, 0, 0.5)', 'red; } body {', 'url(http://evil)', 'url (http://evil)',
      'url\t(http://evil)', 'expression(alert(1))', 'expression (alert(1))', 'javascript:alert(1)',
      '@import "evil.css"', '/* comment */', 'a\\b', '', 'x'.repeat(200), 'x'.repeat(201), 'ok-value', 'linear-gradient(red, blue)'];
    for (const v of cases) expect(rust.isSafeThemeValue(v), v.slice(0, 30)).toBe(isSafeThemeValueTs(v));
  });

  it('isSafeRelPath agrees on traversal / drive / empty-segment corpus', () => {
    const cases = ['assets/theme.css', '../evil', 'a/../b', '/abs', 'C:\\evil', 'c:/evil', 'a//b', '', 'a/./b',
      './a', 'a/b/', '\\\\server\\share', 'a\\b.css', 'x\0y', 'manifest.json', '.hidden/file'];
    for (const p of cases) expect(rust.isSafeRelPath(p), JSON.stringify(p)).toBe(isSafeRelPathTs(p));
  });

  it('normalizeEntryName strips ./ and converts backslashes', () => {
    const cases = [['./assets\\x.png', 'assets/x.png'], ['././a', 'a'], ['a\\b\\c', 'a/b/c'], ['plain', 'plain'], ['./', '']];
    for (const [input, expected] of cases) expect(rust.normalizeEntryName(input), input).toBe(expected);
  });
});
