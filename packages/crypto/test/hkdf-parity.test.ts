import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { deriveAuthProof, deriveKek } from '../src/index.js';

const req = createRequire(import.meta.url);
let native: typeof import('../../../native/core/index.cjs') | null = null;
try {
  native = req('../../../native/core/index.cjs');
} catch {
  native = null;
}

describe('HKDF parity: Rust native vs TS', () => {
  it('deriveKek and deriveAuthProof are hex-identical', () => {
    if (!native) return; // addon not built: skip, TS path remains authoritative
    for (const keyHex of ['42'.repeat(32), '00ff'.repeat(16)]) {
      for (const vaultId of ['vault-1', 'aabbccddeeff00112233445566778899', '']) {
        const masterKey = Buffer.from(keyHex, 'hex');
        expect(native.deriveKek(keyHex, vaultId)).toBe(deriveKek(masterKey, vaultId).toString('hex'));
        expect(native.deriveAuthProof(keyHex, vaultId)).toBe(deriveAuthProof(masterKey, vaultId));
      }
    }
  });
});
