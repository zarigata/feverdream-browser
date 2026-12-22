import { describe, it, expect } from 'vitest';
import { generatePassword, passwordStrength } from '../src/index';

describe('generatePassword boundaries (v229)', () => {
  it('length clamps: 0/negative → 20 default; 7 → 8; 128 stays; 129 → 128', () => {
    expect(generatePassword({ length: 0 }).length).toBe(20); // `|| 20` catches 0
    expect(generatePassword({ length: -5 }).length).toBe(8); // Math.max(8, -5) floors
    expect(generatePassword({ length: 7 }).length).toBe(8);
    expect(generatePassword({ length: 8 }).length).toBe(8);
    expect(generatePassword({ length: 128 }).length).toBe(128);
    expect(generatePassword({ length: 129 }).length).toBe(128);
    expect(generatePassword({ length: 1000 }).length).toBe(128);
  });

  it('no class selected → default mixed charset, no symbols', () => {
    for (let i = 0; i < 20; i++) {
      const p = generatePassword({ length: 20 });
      expect(p).toMatch(/^[a-zA-Z0-9]+$/);
    }
  });

  it('single-class passwords stay inside the class; ambiguous chars excluded', () => {
    const lo = new Set('abcdefghijkmnopqrstuvwxyz');
    const up = new Set('ABCDEFGHJKLMNPQRSTUVWXYZ');
    const dg = new Set('23456789');
    const sy = new Set('!@#$%^&*()-_=+[]{};:,.?');
    for (let i = 0; i < 10; i++) {
      expect([...generatePassword({ length: 20, lowercase: true })].every((c) => lo.has(c))).toBe(true);
      expect([...generatePassword({ length: 20, uppercase: true })].every((c) => up.has(c))).toBe(true);
      expect([...generatePassword({ length: 20, numbers: true })].every((c) => dg.has(c))).toBe(true);
      expect([...generatePassword({ length: 20, symbols: true })].every((c) => sy.has(c))).toBe(true);
    }
  });

  it('two consecutive generations differ (randomness)', () => {
    const a = generatePassword({ length: 32, lowercase: true, uppercase: true, numbers: true, symbols: true });
    const b = generatePassword({ length: 32, lowercase: true, uppercase: true, numbers: true, symbols: true });
    expect(a).not.toBe(b);
  });

  it('passphrase: word count clamps 2→3, 20→16; separator honored', () => {
    expect(generatePassword({ passphrase: true, words: 2 }).split('-')).toHaveLength(3);
    expect(generatePassword({ passphrase: true, words: 20 }).split('-')).toHaveLength(16);
    expect(generatePassword({ passphrase: true, words: 4, separator: '_' }).split('_')).toHaveLength(4);
    expect(generatePassword({ passphrase: true }).split('-')).toHaveLength(5);
  });

  it('passwordStrength: empty, length and diversity tiers', () => {
    expect(passwordStrength('')).toEqual({ score: 0, label: 'Empty', entropyBits: 0 });
    expect(passwordStrength('aaaaaaaa').score).toBe(0);
    expect(passwordStrength('abcd1234').score).toBeGreaterThanOrEqual(1);
    expect(passwordStrength('Abcd1234!xyz').score).toBe(2); // entropy < 80 for 12 chars
    expect(passwordStrength('Abcd1234!xyzAbcd1234!xyz').score).toBe(4);
    expect(passwordStrength('Abcd1234!xyz').entropyBits).toBeGreaterThan(passwordStrength('abcd1234').entropyBits);
  });
});
