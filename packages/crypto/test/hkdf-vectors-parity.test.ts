import { describe, it, expect } from 'vitest';
import { deriveKek, deriveAuthProof } from '../src/index';

// Differential oracle: the same fixed vectors are asserted in the Rust
// seal::tests::hkdf_vectors_match_node_crypto_oracle test, so both
// implementations must agree byte-for-byte with Node's hkdfSync.
describe('HKDF vectors (Node oracle, Rust parity)', () => {
  const key = Buffer.alloc(32, 0x42);

  it('deriveKek matches the oracle for vault-a', () => {
    expect(deriveKek(key, 'vault-a').toString('hex')).toBe(
      '5e900994a5f7090eb1afc1053523b88c66b33c03b9d25f7a387eb93f84162232',
    );
  });

  it('deriveAuthProof matches the oracle for vault-a', () => {
    expect(deriveAuthProof(key, 'vault-a')).toBe(
      '762bf9636788b0c83101cb3a6500f81d1a3cc3b4cb9f97ce986ed88fbbab91d7',
    );
  });

  it('empty vault id (empty salt) and empty ikm match the oracle', () => {
    expect(deriveKek(key, '').toString('hex')).toBe(
      'bc8a529a91970a2cbd05e7f629e74d35a04036c3f1efd89ce7e78458750b8dbc',
    );
    expect(deriveKek(Buffer.alloc(0), 'vault-a').toString('hex')).toBe(
      '4673d07d5788ffc0a35352cb60cd84ecdcd280b7b6da14a981aa18393f056056',
    );
  });
});
