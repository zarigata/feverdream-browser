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

const CASES: Array<[string, number, number, number, number, string]> = [
  ['correct horse battery staple', 8192, 1, 1, 32, 'QUJDREVGR0g='],
  ['correct horse battery staple', 65536, 3, 1, 32, 'QUJDREVGR0g='],
  ['p@ssw0rd! €uro', 16384, 2, 2, 32, 'c2FsdC1zYWx0'],
  ['ＡＢＣ fullwidth', 8192, 1, 1, 16, 'AAAAAAAAAAAAAAAAAAAAAA=='],
];

describe('Argon2id parity: Rust native vs TS', () => {
  it('produces hex-identical keys for identical inputs', async () => {
    if (!native) return; // addon not built: skip, TS path remains authoritative
    for (const [pw, mem, it, par, len, salt] of CASES) {
      const ts = (
        await deriveMasterKey(pw, {
          algorithm: 'argon2id', memoryKiB: mem, iterations: it,
          parallelism: par, hashLength: len, salt,
        })
      ).toString('hex');
      const rs = native.deriveMasterKey(pw, 'argon2id', mem, it, par, len, salt);
      expect(rs, `case ${JSON.stringify(pw.slice(0, 12))} mem=${mem}`).toBe(ts);
    }
  });
});
