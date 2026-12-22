import { describe, it, expect } from 'vitest';
import { looksLikeUrl } from '../src/shared/url';

const rust = require('../../../native/core/index.cjs') as {
  looksLikeUrl: (s: string) => boolean;
};

describe('looksLikeUrl boundary parity (TS vs Rust)', () => {
  it('port boundaries: 0, 1, 65535, 65536, 99999, non-numeric, hex', () => {
    const cases: Array<[string, boolean]> = [
      ['example.com:0', false], ['example.com:1', true], ['example.com:65535', true],
      ['example.com:65536', false], ['example.com:99999', false], ['example.com:abc', false],
      ['example.com:0x50', false], ['localhost:0', false], ['localhost:65535', true],
      ['127.0.0.1:0', false], ['127.0.0.1:65535', true], ['127.0.0.1:65536', false],
      ['https://example.com:0/', false], ['https://example.com:65535/', true],
      ['https://example.com:65536/', false], ['https://example.com:abc/', false],
    ];
    for (const [input, expected] of cases) {
      expect(looksLikeUrl(input), input).toBe(expected);
      expect(rust.looksLikeUrl(input), input).toBe(expected);
    }
  });

  it('IPv4 octet boundaries: 255 ok, 256 bad, 4-digit group bad', () => {
    const cases: Array<[string, boolean]> = [
      ['255.255.255.255', true], ['256.1.1.1', false], ['1.2.3.256', false],
      ['01.2.3.4', true], ['1.2.3.4', true], ['1.2.3', false], ['1.2.3.4.5', false],
      ['1234.1.1.1', false], ['1.2.3.4/path', true], ['255.255.255.256', false],
    ];
    for (const [input, expected] of cases) {
      expect(looksLikeUrl(input), input).toBe(expected);
      expect(rust.looksLikeUrl(input), input).toBe(expected);
    }
  });

  it('TLD length and bare-TLD boundaries', () => {
    const cases: Array<[string, boolean]> = [
      ['example.c', false], ['example.co', true], ['a.bc', true],
      ['co.uk', false], ['com.br', false], ['example.co.uk', true],
      ['example.com.br', true], ['COM.BR', false],
    ];
    for (const [input, expected] of cases) {
      expect(looksLikeUrl(input), input).toBe(expected);
      expect(rust.looksLikeUrl(input), input).toBe(expected);
    }
  });

  it('host label shape: TS HOSTLIKE_RE rejects edge hyphens/underscores/empty labels', () => {
    const cases: Array<[string, boolean]> = [
      ['exa_mple.com', false], ['-example.com', false], ['example-.com', true], // SINGLE_WORD_DOMAIN_RE allows trailing hyphen
      ['a..com', false], ['.example.com', false], ['example.com.', false],
      ['ex-ample.com', true], ['a1.example.com', true],
    ];
    for (const [input, expected] of cases) {
      expect(looksLikeUrl(input), input).toBe(expected);
      expect(rust.looksLikeUrl(input), input).toBe(expected);
    }
  });

  it('scheme vs host:port disambiguation and known schemes', () => {
    const cases: Array<[string, boolean]> = [
      ['https://example.com', true], ['HTTPS://example.com', true],
      ['localhost:3000', true], ['example.com:8080/x', true],
      ['http2://example.com', false], ['custom-scheme:foo', false],
      ['mailto:a@b.c', true], ['tel:+1234', true], ['unknown:123', false],
      ['example.com:123', true], ['unknown:abc', false],
    ];
    for (const [input, expected] of cases) {
      expect(looksLikeUrl(input), input).toBe(expected);
      expect(rust.looksLikeUrl(input), input).toBe(expected);
    }
  });

  it('whitespace and empty inputs', () => {
    for (const input of ['', '   ', 'hello world', 'exa mple.com', 'example.com ']) {
      // Trailing space: TS trims first, so 'example.com ' -> true in both.
      const expected = input.trim() === 'example.com';
      expect(looksLikeUrl(input), JSON.stringify(input)).toBe(expected);
      expect(rust.looksLikeUrl(input), JSON.stringify(input)).toBe(expected);
    }
  });
});
