import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { deriveMasterKey } from '../src/index.js';

const req = createRequire(import.meta.url);
let native: typeof import('../../../native/core/index.cjs') | null = null;
try {
  native = req('../../../native/core/index.cjs');
} catch {
  native = null;
}

const describeNative = native ? describe : describe.skip;

function rng(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describeNative('Argon2id: pinned absolute value + seeded differential', () => {
  it('pinned absolute value at the minimum legal corner (8192/1/1/32)', async () => {
    const salt = Buffer.from('somesalt').toString('base64');
    const PIN = '07200454a4c2369a893741c6bf6355f29bf357857cc5eb8e8795104fbe70a38e';
    const ts = (await deriveMasterKey('password', {
      algorithm: 'argon2id', memoryKiB: 8192, iterations: 1, parallelism: 1, hashLength: 32, salt,
    })).toString('hex');
    expect(ts).toBe(PIN);
    expect(native!.deriveMasterKey('password', 'argon2id', 8192, 1, 1, 32, salt)).toBe(PIN);
  });

  it('50 seeded random cases agree byte-for-byte', async () => {
    const rand = rng(20261222);
    const pick = <T,>(arr: T[]): T => arr[Math.floor(rand() * arr.length)];
    const passwords = ['pw', 'correct horse battery staple', 'p@ssw0rd! €uro', 'ＡＢＣ fullwidth', 'a'.repeat(64), 'with space ', '\ttab'];
    const memories = [8192, 16384, 32768, 65536];
    const iters = [1, 2, 3];
    const pars = [1, 2, 4];
    const lens = [16, 32, 64];
    for (let i = 0; i < 50; i++) {
      const pw = pick(passwords);
      const mem = pick(memories);
      const it = pick(iters);
      const par = pick(pars);
      const len = pick(lens);
      const saltBytes = Buffer.alloc(8 + Math.floor(rand() * 24));
      for (let j = 0; j < saltBytes.length; j++) saltBytes[j] = Math.floor(rand() * 256);
      const salt = saltBytes.toString('base64');
      const ts = (await deriveMasterKey(pw, {
        algorithm: 'argon2id', memoryKiB: mem, iterations: it, parallelism: par, hashLength: len, salt,
      })).toString('hex');
      const rs = native!.deriveMasterKey(pw, 'argon2id', mem, it, par, len, salt);
      expect(rs, `seed case ${i}: ${JSON.stringify({ pw, mem, it, par, len, salt })}`).toBe(ts);
    }
  });
});
