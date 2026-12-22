import { describe, it, expect } from 'vitest';
import { generatePassword, passwordStrength } from '../src/index';

describe('generatePassword invariants 270', () => {
  it('length clamps to [8, 128], default 20', () => {
    expect(generatePassword({ length: 0, lowercase: true, uppercase: false, numbers: false, symbols: false })).toHaveLength(20);
    expect(generatePassword({ length: 1, lowercase: true, uppercase: false, numbers: false, symbols: false })).toHaveLength(8);
    expect(generatePassword({ length: 999, lowercase: true, uppercase: false, numbers: false, symbols: false })).toHaveLength(128);
    expect(generatePassword({ length: 20, lowercase: true, uppercase: false, numbers: false, symbols: false })).toHaveLength(20);
  });

  it('only enabled classes appear (charset hygiene, no ambiguous I/l/1/O/0)', () => {
    for (let k = 0; k < 20; k++) {
      const pw = generatePassword({ length: 32, lowercase: true, uppercase: false, numbers: false, symbols: false });
      expect(pw).toMatch(/^[a-z]+$/);
      expect(pw).not.toContain('l'); // lowercase charset omits ambiguous 'l'
      const digits = generatePassword({ length: 32, lowercase: false, uppercase: false, numbers: true, symbols: false });
      expect(digits).toMatch(/^[23456789]+$/);
    }
  });

  it('passphrase: words clamped [3,16], separator, no spaces in words', () => {
    const base = { length: 20, lowercase: true, uppercase: false, numbers: false, symbols: false, passphrase: true } as const;
    expect(generatePassword({ ...base, words: 1 }).split('-')).toHaveLength(3);
    expect(generatePassword({ ...base, words: 99 }).split('-')).toHaveLength(16);
    expect(generatePassword({ ...base, words: 3, separator: '_' })).toMatch(/^[a-z]+(_[a-z]+){2}$/);
  });

  it('uniqueness over 1000 passwords (collision sanity)', () => {
    const set = new Set(Array.from({ length: 1000 }, () => generatePassword({ length: 20, lowercase: true, uppercase: true, numbers: true, symbols: true })));
    expect(set.size).toBe(1000);
  });

  it('passwordStrength monotonic thresholds', () => {
    expect(passwordStrength('').score).toBe(0);
    expect(passwordStrength('a'.repeat(20)).score).toBeLessThanOrEqual(1);
    expect(passwordStrength('Tr0ub4dor!&3xZ9qW8v').entropyBits).toBeGreaterThan(40);
    expect(passwordStrength('Tr0ub4dor!&3xZ9qW8v').score).toBeGreaterThanOrEqual(2);
  });
});
