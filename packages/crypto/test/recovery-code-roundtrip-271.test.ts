import { describe, it, expect } from 'vitest';
import { generateRecoveryCode, parseRecoveryCode, base32Encode, base32Decode, recoveryChecksum } from '../src/index';

describe('recovery code round-trip 271', () => {
  it('generate → parse round-trips secret exactly, format 14 groups of 4', () => {
    for (let k = 0; k < 50; k++) {
      const { code, secret } = generateRecoveryCode();
      expect(code.split('-')).toHaveLength(14);
      expect(code.replace(/-/g, '')).toHaveLength(56);
      expect(parseRecoveryCode(code)).toEqual(secret);
    }
  });

  it('tolerant parsing: lowercase + extra whitespace accepted', () => {
    const { code, secret } = generateRecoveryCode();
    expect(parseRecoveryCode(code.toLowerCase())).toEqual(secret);
    expect(parseRecoveryCode('  ' + code.split('-').join(' ') + ' ')).toEqual(secret);
  });

  it('boundary lengths 55 / 56 / 57 chars and empty rejected', () => {
    const { code } = generateRecoveryCode();
    const raw = code.replace(/-/g, '');
    expect(() => parseRecoveryCode(raw.slice(0, 55))).toThrow('invalid recovery code length');
    expect(() => parseRecoveryCode(raw + 'A')).toThrow('invalid recovery code length');
    expect(() => parseRecoveryCode('')).toThrow('invalid recovery code length');
  });

  it('single-char tampering in secret or checksum rejects (checksum mismatch)', () => {
    const { code } = generateRecoveryCode();
    const raw = code.replace(/-/g, '');
    const flip = (s: string, i: number) => s.slice(0, i) + (s[i] === '0' ? '1' : '0') + s.slice(i + 1);
    expect(() => parseRecoveryCode(flip(raw, 0))).toThrow('checksum mismatch');
    expect(() => parseRecoveryCode(flip(raw, 55))).toThrow('checksum mismatch');
  });

  it('base32 encode/decode round-trips all length residues 0..5 and checksum is 4 chars', () => {
    for (let n = 0; n <= 5; n++) {
      const bytes = Buffer.from(Array.from({ length: n }, (_, i) => i * 37 % 256));
      expect(base32Decode(base32Encode(bytes))).toEqual(bytes);
    }
    expect(recoveryChecksum(Buffer.alloc(32))).toHaveLength(4);
    expect(base32Encode(Buffer.from([0xff]))).toBe('ZW'); // 11111=31→Z, padded 111→24→W
  });
});
