import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { validateKdfParams, deriveMasterKey, type KdfParams } from '../src/index.js';

const require = createRequire(import.meta.url);
// Rust native binding (darwin-arm64 in this repo; test is skipped elsewhere).
let native: {
  deriveMasterKey: (
    password: string, algorithm: string, memoryKib: number, iterations: number,
    parallelism: number, hashLength: number, saltB64: string,
  ) => string;
} | null = null;
try {
  native = require('../../../native/core/index.cjs');
} catch {
  native = null;
}

const describeNative = native ? describe : describe.skip;
const SALT = 'QUJDREVGR0g='; // 8 bytes (minimum salt)

function params(over: Partial<KdfParams> = {}): KdfParams {
  return {
    algorithm: 'argon2id',
    memoryKiB: 8192,
    iterations: 1,
    parallelism: 1,
    hashLength: 16,
    salt: SALT,
    ...over,
  };
}

// −1 below min, exactly min, min+1, max, max+1 for each bounded field.
// Rust N-API takes i64s, so non-integers are checked TS-only.
const BOUNDARIES: Array<{ field: keyof KdfParams; values: number[] }> = [
  { field: 'memoryKiB', values: [8191, 8192, 8193, 1048576, 1048577] },
  { field: 'iterations', values: [0, 1, 2, 64, 65] },
  { field: 'parallelism', values: [0, 1, 2, 8, 9] },
  { field: 'hashLength', values: [15, 16, 17, 64, 65] },
];

function tsAccepts(p: KdfParams): boolean {
  try { validateKdfParams(p); return true; } catch { return false; }
}

describe('KDF param boundaries: TS validation (−1 / min / min+1 / max / max+1)', () => {
  for (const { field, values } of BOUNDARIES) {
    for (const v of values) {
      const p = params({ [field]: v } as Partial<KdfParams>);
      it(`${field}=${v} → ${tsAccepts(p) ? 'accept' : 'reject'}`, () => {
        if (tsAccepts(p)) expect(() => validateKdfParams(p)).not.toThrow();
        else expect(() => validateKdfParams(p)).toThrow();
      });
    }
  }

  it('non-integer values are rejected', () => {
    expect(() => validateKdfParams(params({ memoryKiB: 8192.5 }))).toThrow();
    expect(() => validateKdfParams(params({ iterations: 1.5 }))).toThrow();
  });

  it('non-argon2id algorithm is rejected', () => {
    expect(() => validateKdfParams(params({ algorithm: 'argon2i' as KdfParams['algorithm'] }))).toThrow();
  });
});

describeNative('KDF param boundaries: Rust vs TS accept/reject agreement', () => {
  for (const { field, values } of BOUNDARIES) {
    for (const v of values) {
      it(`${field}=${v}: Rust and TS agree`, () => {
        const p = params({ [field]: v } as Partial<KdfParams>);
        let rustOk = true;
        try {
          native!.deriveMasterKey('pw', p.algorithm, p.memoryKiB, p.iterations, p.parallelism, p.hashLength, p.salt);
        } catch { rustOk = false; }
        expect(rustOk).toBe(tsAccepts(p));
      });
    }
  }

  it('both engines derive identical bytes at the minimum corner', async () => {
    const p = params();
    const ts = await deriveMasterKey('pw', p);
    const rs = Buffer.from(native!.deriveMasterKey('pw', p.algorithm, p.memoryKiB, p.iterations, p.parallelism, p.hashLength, p.salt), 'hex');
    expect(rs.equals(ts)).toBe(true);
  });
});
