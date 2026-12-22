import { describe, it, expect } from 'vitest';
import { resolveAddress, normalizeNavUrl } from '../src/shared/url';

// Fixed-seed LCG generates address inputs; invariants must hold for all.
function lcg(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32);
}

const ALPHA = 'abcdefghijklmnopqrstuvwxyz0123456789';
const LETTERS = 'abcdefghijklmnopqrstuvwxyz';

function word(rnd: () => number, n: number): string {
  return Array.from({ length: n }, () => ALPHA[Math.floor(rnd() * ALPHA.length)]).join('');
}

// TLDs must be alphabetic ({2,}) in both TS HOSTLIKE_RE and Rust address.rs;
// a digit TLD (e.g. `pixm.732`) is search text, by design.
function tld(rnd: () => number, n: number): string {
  return Array.from({ length: n }, () => LETTERS[Math.floor(rnd() * LETTERS.length)]).join('');
}

describe('resolveAddress: seeded invariants (Rust resolve.rs parity)', () => {
  it('generated plain domains always resolve to https:// and never search', () => {
    const rnd = lcg(189);
    for (let i = 0; i < 40; i++) {
      const host = `${word(rnd, 3 + Math.floor(rnd() * 5))}.${tld(rnd, 3)}`;
      const { url, isSearch } = resolveAddress(host);
      expect(isSearch, host).toBe(false);
      expect(url, host).toBe(`https://${host}`);
    }
  });

  it('generated plain domains in reverse input order give identical results', () => {
    const rnd = lcg(189);
    const hosts = Array.from({ length: 12 }, () => `${word(rnd, 4)}.${tld(rnd, 3)}`);
    const forward = hosts.map((h) => resolveAddress(h));
    const backward = [...hosts].reverse().map((h) => resolveAddress(h));
    expect(forward).toEqual([...backward].reverse());
  });

  it('dangerous schemes and invalid hosts always become searches', () => {
    for (const bad of [
      'javascript:alert(1)',
      'vbscript:msgbox',
      'data:text/html,<h1>x</h1>',
      'file:///etc/passwd',
      '256.1.1.1',
      'example.com:65536',
      'example.com:0x50',
      'co.uk',
    ]) {
      expect(resolveAddress(bad).isSearch, bad).toBe(true);
    }
  });

  it('normalizeNavUrl preserves deep-link tail and lowercases the page only', () => {
    expect(normalizeNavUrl('feverdream://Settings#Shields')).toBe('feverdream://settings#Shields');
    expect(normalizeNavUrl('feverdream:settings?tab=Privacy')).toBe('feverdream://settings?tab=Privacy');
    expect(normalizeNavUrl('feverdream://')).toBe('feverdream://newtab');
  });
});
