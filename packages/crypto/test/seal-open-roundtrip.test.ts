import { describe, it, expect } from 'vitest';
import {
  sealString, openString, sealBytes, openBytes, sealJson, openJson, recordAad,
} from '../src/index.js';

// Fixed seed key: bytes 0x00..0x1f.
const KEY = Buffer.from(Array.from({ length: 32 }, (_, i) => i));
const AAD = recordAad('passwords', 'r1', 'password', 3);

describe('seal/open round-trip and tamper rejection', () => {
  it('round-trips empty, short, unicode, and 10k-char plaintexts', () => {
    for (const plaintext of ['', 'x', 'héllo 🔐 world', 'x'.repeat(10_000), '{"nested":true}']) {
      const sealed = sealString(KEY, plaintext, AAD);
      expect(sealed.split('.')).toHaveLength(4);
      expect(openString(KEY, sealed, AAD)).toBe(plaintext);
    }
  });

  it('sealJson/openJson round-trips structured values', () => {
    const value = { url: 'https://ex.example', tags: ['a', 'b'], n: 42 };
    expect(openJson(KEY, sealJson(KEY, value, AAD), AAD)).toEqual(value);
  });

  it('two seals of the same plaintext differ (random IV) but both open', () => {
    const a = sealString(KEY, 'same', AAD);
    const b = sealString(KEY, 'same', AAD);
    expect(a).not.toBe(b);
    expect(openString(KEY, a, AAD)).toBe('same');
    expect(openString(KEY, b, AAD)).toBe('same');
  });

  it('flipping one base64 char in iv, ct, or tag rejects decryption', () => {
    const sealed = sealString(KEY, 'secret', AAD);
    const flip = (part: number) => {
      const parts = sealed.split('.');
      const p = parts[part]!;
      parts[part] = (p[0] === 'A' ? 'B' : 'A') + p.slice(1);
      return parts.join('.');
    };
    expect(() => openString(KEY, flip(1), AAD)).toThrow();
    expect(() => openString(KEY, flip(2), AAD)).toThrow();
    expect(() => openString(KEY, flip(3), AAD)).toThrow();
  });

  it('wrong AAD, wrong key, and malformed envelopes throw', () => {
    const sealed = sealString(KEY, 'secret', AAD);
    expect(() => openString(KEY, sealed, recordAad('passwords', 'r1', 'password', 4))).toThrow();
    expect(() => openString(KEY, sealed, recordAad('bookmarks', 'r1', 'password', 3))).toThrow();
    expect(() => openString(Buffer.alloc(32, 0xff), sealed, AAD)).toThrow();
    expect(() => openString(KEY, 'not-an-envelope', AAD)).toThrow();
    expect(() => openString(KEY, sealed.replace('FD1.', 'XX1.'), AAD)).toThrow(/unsupported envelope/);
  });

  it('sealBytes rejects non-32-byte keys; openBytes checks iv/tag lengths', () => {
    expect(() => sealBytes(Buffer.alloc(31), Buffer.from('x'), AAD)).toThrow(/32-byte/);
    expect(() => sealBytes(Buffer.alloc(33), Buffer.from('x'), AAD)).toThrow(/32-byte/);
    const env = sealBytes(KEY, Buffer.from('hello'), AAD);
    expect(openBytes(KEY, env, AAD).toString()).toBe('hello');
    expect(() => openBytes(KEY, { ...env, iv: Buffer.alloc(11).toString('base64') }, AAD)).toThrow(/malformed/);
    expect(() => openBytes(KEY, { ...env, tag: Buffer.alloc(15).toString('base64') }, AAD)).toThrow(/malformed/);
  });
});
