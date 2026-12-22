import { describe, it, expect } from 'vitest';
import { base32Encode, base32Decode, parseRecoveryCode, generateRecoveryCode, recoveryChecksum } from '../src/index';

describe('base32 Crockford oracle (Rust crypto.rs parity)', () => {
  it('encode/decode round-trips boundary lengths 0..=5 and 32', () => {
    for (const len of [0, 1, 2, 3, 4, 5, 32]) {
      const bytes = Buffer.from(Array.from({ length: len }, (_, i) => (i * 7 + 1) & 0xff));
      expect(base32Decode(base32Encode(bytes))).toEqual(bytes);
    }
    expect(base32Encode(Buffer.from([0]))).toBe('00');
    expect(base32Encode(Buffer.from([0xff]))).toBe('ZW');
  });

  it('decode strips non-alphabet chars and is case-insensitive', () => {
    expect(base32Decode('ab!cd')).toEqual(base32Decode('ABCD'));
    expect(base32Decode('ilou')).toEqual(Buffer.from([])); // I/L/O/U are not in the alphabet
  });

  it('recovery code round-trips; checksum is first 4 chars of base32(sha256(secret)[..4])', () => {
    const { code, secret } = generateRecoveryCode();
    expect(code).toHaveLength(69); // 56 chars + 13 dashes
    expect(parseRecoveryCode(code)).toEqual(secret);
    expect(parseRecoveryCode(code.toLowerCase())).toEqual(secret);
    expect(recoveryChecksum(secret)).toBe(code.replaceAll('-', '').slice(52));
  });

  it('tampered codes rejected: length, checksum, bad first char', () => {
    const { code } = generateRecoveryCode();
    expect(() => parseRecoveryCode('AAAA')).toThrow(/length/);
    const flipped = `${code[0] === '0' ? '1' : '0'}${code.slice(1)}`;
    expect(() => parseRecoveryCode(flipped)).toThrow();
    expect(() => parseRecoveryCode(`${code.slice(0, -1)}${code.at(-1) === '0' ? '1' : '0'}`)).toThrow(/checksum/);
  });
});
