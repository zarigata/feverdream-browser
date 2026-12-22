import { describe, it, expect } from 'vitest';
import { deriveMasterKey, validateKdfParams } from '../../../packages/crypto/src/index.js';

const rust = require('../../../native/core/index.cjs') as {
  deriveMasterKey: (
    password: string, algorithm: string, memoryKiB: number, iterations: number,
    parallelism: number, hashLength: number, saltB64: string,
  ) => string;
  validateKdfParams: (
    algorithm: string, memoryKiB: number, iterations: number,
    parallelism: number, hashLength: number, saltB64: string,
  ) => string;
};

const SALT8 = Buffer.from('ABCDEFGH').toString('base64'); // 8 bytes
const SALT64 = Buffer.from('A'.repeat(64)).toString('base64'); // 64 bytes

const rustDerive = (pw: string, memoryKiB = 8192, iterations = 1, parallelism = 1, hashLength = 32, saltB64 = SALT8) =>
  rust.deriveMasterKey(pw, 'argon2id', memoryKiB, iterations, parallelism, hashLength, saltB64);

const tsDerive = (pw: string, memoryKiB = 8192, iterations = 1, parallelism = 1, hashLength = 32, saltB64 = SALT8) =>
  deriveMasterKey(pw, {
    algorithm: 'argon2id', memoryKiB, iterations, parallelism, hashLength, salt: saltB64,
  });

describe('KDF parity at parameter boundaries', () => {
  it('min legal params (8192/1/1/32) produce identical keys', async () => {
    const tsKey = (await tsDerive('correct horse battery staple')).toString('hex');
    expect(rustDerive('correct horse battery staple')).toBe(tsKey);
  });

  it('hashLength boundaries 16 and 64 agree; lengths are exact', async () => {
    for (const hashLength of [16, 64]) {
      const tsKey = (await tsDerive('pw', 8192, 1, 1, hashLength)).toString('hex');
      const rustKey = rustDerive('pw', 8192, 1, 1, hashLength);
      expect(rustKey).toBe(tsKey);
      expect(rustKey).toHaveLength(hashLength * 2);
    }
  });

  it('salt length boundaries 8 and 64 agree', async () => {
    expect(rustDerive('pw', 8192, 1, 1, 32, SALT64)).toBe((await tsDerive('pw', 8192, 1, 1, 32, SALT64)).toString('hex'));
  });

  it('NFKC normalization: full-width password derives the same key as ASCII', async () => {
    const ascii = (await tsDerive('pass')).toString('hex');
    expect((await tsDerive('ｐａｓｓ')).toString('hex')).toBe(ascii);
    expect(rustDerive('ｐａｓｓ')).toBe(ascii);
    expect(rustDerive('pass')).toBe(ascii);
  });

  it('validateKdfParams rejects below/at/above every limit identically', () => {
    const cases: Array<[string, number, number, number, number, string, boolean]> = [
      ['argon2id', 8191, 1, 1, 32, SALT8, false],
      ['argon2id', 8192, 1, 1, 32, SALT8, true],
      ['argon2id', 1048576, 1, 1, 32, SALT8, true],
      ['argon2id', 1048577, 1, 1, 32, SALT8, false],
      ['argon2id', 8192, 0, 1, 32, SALT8, false],
      ['argon2id', 8192, 64, 1, 32, SALT8, true],
      ['argon2id', 8192, 65, 1, 32, SALT8, false],
      ['argon2id', 8192, 1, 0, 32, SALT8, false],
      ['argon2id', 8192, 1, 8, 32, SALT8, true],
      ['argon2id', 8192, 1, 9, 32, SALT8, false],
      ['argon2id', 8192, 1, 1, 15, SALT8, false],
      ['argon2id', 8192, 1, 1, 64, SALT8, true],
      ['argon2id', 8192, 1, 1, 65, SALT8, false],
      ['argon2i', 8192, 1, 1, 32, SALT8, false],
      ['ARGON2ID', 8192, 1, 1, 32, SALT8, false],
      ['argon2id', 8192, 1, 1, 32, Buffer.from('1234567').toString('base64'), false],
      ['argon2id', 8192, 1, 1, 32, Buffer.from('A'.repeat(65)).toString('base64'), false],
    ];
    for (const [alg, mem, iter, par, hash, salt, ok] of cases) {
      const rustOk = (() => { try { return rust.validateKdfParams(alg, mem, iter, par, hash, salt) === 'ok'; } catch { return false; } })();
      const tsOk = (() => { try { validateKdfParams({ algorithm: alg, memoryKiB: mem, iterations: iter, parallelism: par, hashLength: hash, salt }); return true; } catch { return false; } })();
      expect(rustOk, `rust ${alg} ${mem}/${iter}/${par}/${hash}`).toBe(ok);
      expect(tsOk, `ts ${alg} ${mem}/${iter}/${par}/${hash}`).toBe(ok);
    }
  });

  it('deriveMasterKey rejects out-of-range params in both engines', async () => {
    await expect(tsDerive('pw', 8191)).rejects.toThrow(/invalid KDF/);
    expect(() => rustDerive('pw', 8191)).toThrow();
    expect(() => rustDerive('pw', 8192, 1, 1, 15)).toThrow();
  });
});
