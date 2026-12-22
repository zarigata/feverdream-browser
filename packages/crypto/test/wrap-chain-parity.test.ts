import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { makeKdfParams, unwrapVek, wrapVek } from '../src/index.js';

const req = createRequire(import.meta.url);
let native: typeof import('../../../native/core/index.cjs') | null = null;
try {
  native = req('../../../native/core/index.cjs');
} catch {
  native = null;
}

describe('wrapVek chain parity: Rust KEK vs TS envelope', () => {
  it('Rust-derived KEK authenticates a TS-wrapped VEK; wrong vault rejected both ways', () => {
    if (!native) return; // addon not built: skip, TS path remains authoritative
    const mkHex = 'ab'.repeat(32);
    const mk = Buffer.from(mkHex, 'hex');
    const wrapped = wrapVek(Buffer.from('cd'.repeat(32), 'hex'), mk, 'vault-xyz', makeKdfParams());
    const fd1 = `FD1.${wrapped.iv}.${wrapped.ct}.${wrapped.tag}`;

    // If GCM authentication failed, Rust would report decryption failure.
    // The UTF-8 error proves the tag verified and the binary VEK decrypted.
    expect(() => native.openString(native.deriveKek(mkHex, 'vault-xyz'), fd1, wrapped.aad))
      .toThrow('plaintext is not valid UTF-8');

    expect(() => native.openString(native.deriveKek(mkHex, 'vault-xyz'), fd1, 'fd/v1/wrap:v1:other'))
      .toThrow('decryption failed');
    expect(() => unwrapVek(wrapped, mk, 'other-vault')).toThrow();
  });
});
