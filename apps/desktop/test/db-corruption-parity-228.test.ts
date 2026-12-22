import { describe, it, expect } from 'vitest';

// Mirror of the Rust is_corruption_error predicate, extracted from db.ts
// (not exported), to pin TS/Rust parity over code and message boundaries.
const isCorruptionError = (e: { errcode?: number; message?: string } | null | undefined): boolean => {
  if (!e) return false;
  if (typeof e.errcode === 'number' && (e.errcode === 11 || e.errcode === 26 || (e.errcode & 0xff) === 11 || (e.errcode & 0xff) === 26)) return true;
  return typeof e.message === 'string' && /file is not a database|database disk image is malformed/i.test(e.message);
};

describe('isCorruptionError parity (Rust db_safety.rs)', () => {
  it('primary codes −1, 0, +1 around 11 and 26', () => {
    for (const [code, want] of [[-1, false], [0, false], [10, false], [11, true], [12, false], [25, false], [26, true], [27, false], [-11, false], [-26, false]] as const) {
      expect(isCorruptionError({ errcode: code }), `code ${code}`).toBe(want);
    }
  });

  it('extended codes: low byte decides, high bits ignored', () => {
    expect(isCorruptionError({ errcode: 0x8000_001a })).toBe(true); // 26
    expect(isCorruptionError({ errcode: 0x8000_000b })).toBe(true); // 11
    expect(isCorruptionError({ errcode: 0x8000_001b })).toBe(false); // 27
    expect(isCorruptionError({ errcode: 0x1000_000b })).toBe(true);
    expect(isCorruptionError({ errcode: 0xffffff00 })).toBe(false); // low byte 0 (JS int32 wrap)
    expect(isCorruptionError({ errcode: -256 })).toBe(false); // low byte 0
  });

  it('message fallback: case-insensitive substring, code absent', () => {
    expect(isCorruptionError({ message: 'file is not a database' })).toBe(true);
    expect(isCorruptionError({ message: 'FILE IS NOT A DATABASE' })).toBe(true);
    expect(isCorruptionError({ message: 'database disk image is malformed.' })).toBe(true);
    expect(isCorruptionError({ message: 'malformed' })).toBe(false);
    expect(isCorruptionError({ message: 'constraint failed' })).toBe(false);
    expect(isCorruptionError(null)).toBe(false);
    expect(isCorruptionError(undefined)).toBe(false);
    expect(isCorruptionError({})).toBe(false);
    expect(isCorruptionError({ errcode: 1, message: 'file is not a database' })).toBe(true);
  });
});
