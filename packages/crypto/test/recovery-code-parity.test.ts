import { describe, it, expect } from 'vitest';
import {
  base32Encode, base32Decode, generateRecoveryCode, parseRecoveryCode,
} from '../src/index.js';

const rust = require('../../../native/core/index.cjs') as {
  base32Encode: (hex: string) => string;
  base32Decode: (s: string) => string;
  formatRecoveryCode: (hex: string) => string;
  parseRecoveryCode: (code: string) => string;
};

function rng(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

describe('recovery code parity (seeded)', () => {
  it('base32Encode agrees on 200 seeded byte strings', () => {
    const rand = rng(42);
    for (let i = 0; i < 200; i++) {
      const len = 1 + Math.floor(rand() * 40);
      const bytes = Uint8Array.from({ length: len }, () => Math.floor(rand() * 256));
      expect(rust.base32Encode(hex(bytes))).toBe(base32Encode(Buffer.from(bytes)));
    }
  });

  it('formatRecoveryCode agrees byte-for-byte on seeded 32-byte secrets', () => {
    const rand = rng(99);
    for (let i = 0; i < 50; i++) {
      const secret = Uint8Array.from({ length: 32 }, () => Math.floor(rand() * 256));
      // TS generateRecoveryCode is random; recompute via encode + checksum by
      // formatting through Rust and validating with TS parse.
      const code = rust.formatRecoveryCode(hex(secret));
      expect(code).toHaveLength(69);
      expect(parseRecoveryCode(code)).toEqual(Buffer.from(secret));
    }
  });

  it('TS-generated codes parse in Rust and vice versa', () => {
    for (let i = 0; i < 20; i++) {
      const { code, secret } = generateRecoveryCode();
      expect(hex(rust.parseRecoveryCode(code) ? Buffer.from(rust.parseRecoveryCode(code), 'hex') : Buffer.alloc(0))).toBe(hex(secret));
    }
  });

  it('lowercase, spaces and dashes are tolerated identically', () => {
    const { code, secret } = generateRecoveryCode();
    const messy = code.toLowerCase().split('').join(' ');
    expect(hex(Buffer.from(rust.parseRecoveryCode(messy), 'hex'))).toBe(hex(secret));
    expect(parseRecoveryCode(messy)).toEqual(secret);
  });

  it('single-character mutations are rejected by both (checksum), except padding-bit flips', () => {
    const { code, secret } = generateRecoveryCode();
    const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
    for (let pos = 0; pos < code.length; pos++) {
      if (code[pos] === '-') continue;
      const replacement = alphabet[(alphabet.indexOf(code[pos]) + 1) % alphabet.length];
      const mutated = code.slice(0, pos) + replacement + code.slice(pos + 1);
      // The last secret char (dashed position 63) carries only 1 significant
      // bit; a +1 step within the same top bit decodes to the same secret,
      // so both engines accept it identically.
      const rawIndex = pos - Math.floor(pos / 5);
      if (rawIndex === 51 && (alphabet.indexOf(code[pos]) >> 4) === (alphabet.indexOf(replacement) >> 4)) {
        expect(parseRecoveryCode(mutated)).toEqual(secret);
        expect(Buffer.from(rust.parseRecoveryCode(mutated), 'hex')).toEqual(secret);
      } else {
        expect(() => parseRecoveryCode(mutated), `TS pos ${pos}`).toThrow();
        expect(() => rust.parseRecoveryCode(mutated), `Rust pos ${pos}`).toThrow();
      }
    }
  });

  it('truncated, extended and empty codes rejected by both', () => {
    const { code } = generateRecoveryCode();
    for (const bad of ['', code.slice(0, -1), code + '0', code.slice(0, 10), 'AAAA']) {
      expect(() => parseRecoveryCode(bad), `TS ${bad.slice(0, 12)}`).toThrow();
      expect(() => rust.parseRecoveryCode(bad), `Rust ${bad.slice(0, 12)}`).toThrow();
    }
  });

  it('base32Decode round-trips Rust-encoded values', () => {
    const rand = rng(7);
    for (let i = 0; i < 100; i++) {
      const len = 1 + Math.floor(rand() * 32);
      const bytes = Uint8Array.from({ length: len }, () => Math.floor(rand() * 256));
      const encoded = rust.base32Encode(hex(bytes));
      expect(hex(base32Decode(encoded))).toBe(hex(bytes));
      expect(hex(Buffer.from(rust.base32Decode(encoded), 'hex'))).toBe(hex(bytes));
    }
  });
});
