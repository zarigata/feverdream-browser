import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { openString, sealString } from '../src/index.js';

const req = createRequire(import.meta.url);
let native: typeof import('../../../native/core/index.cjs') | null = null;
try {
  native = req('../../../native/core/index.cjs');
} catch {
  native = null;
}

describe('AES-256-GCM cross-engine parity: Rust native vs TS', () => {
  it('Rust-sealed envelopes open in TS and TS-sealed envelopes open in Rust', () => {
    if (!native) return; // addon not built: skip, TS path remains authoritative
    const keyHex = '42'.repeat(32);
    const key = Buffer.from(keyHex, 'hex');
    const aad = 'fd/v1:passwords:p1:entry:2';

    const rustEnv = native.sealString(keyHex, 'cross-engine secret', aad, '0102030405060708090a0b0c');
    expect(rustEnv.startsWith('FD1.')).toBe(true);
    expect(openString(key, rustEnv, aad)).toBe('cross-engine secret');

    const tsEnv = sealString(key, 'ts sealed payload', aad);
    expect(tsEnv.startsWith('FD1.')).toBe(true);
    expect(native.openString(keyHex, tsEnv, aad)).toBe('ts sealed payload');

    // Tampered ciphertext must be rejected by both engines.
    const tampered = `${rustEnv.slice(0, 20)}${rustEnv[20] === 'A' ? 'B' : 'A'}${rustEnv.slice(21)}`;
    expect(() => native.openString(keyHex, tampered, aad)).toThrow();
    expect(() => openString(key, tampered, aad)).toThrow();
  });
});
