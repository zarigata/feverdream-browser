import { describe, expect, it } from 'vitest';

// Replica of the repaired sync.ts:529 comparison. Both metas are
// independently JSON.parse'd (local file + remote Drive content), so
// reference equality is always false; serialized comparison is required.
const wrappedVek = (ct: string) => ({
  v: 1, alg: 'A256GCM', iv: 'AQIDBAU=', ct, tag: 'AAAAAAAAAAAAAAAAAAAAAA==',
  aad: 'fd/v1/wrap:v1:abc', kdf: { algorithm: 'argon2id', memoryKiB: 19456, iterations: 2, parallelism: 1, hashLength: 32, salt: 'c2FsdA==' },
});

function remoteLooksChanged(remote: unknown, local: unknown): boolean {
  return JSON.stringify(remote) !== JSON.stringify(local);
}

describe('sync wrappedVek content comparison', () => {
  it('identical content from independent parses is equal (no spurious warning)', () => {
    const a = JSON.parse(JSON.stringify(wrappedVek('Y2lwaGVydGV4')));
    const b = JSON.parse(JSON.stringify(wrappedVek('Y2lwaGVydGV4')));
    expect(a !== b).toBe(true); // reference check would (wrongly) fire
    expect(remoteLooksChanged(a, b)).toBe(false);
  });

  it('different ct (password change re-wrap) is detected', () => {
    expect(remoteLooksChanged(wrappedVek('bmV3LXNlYWxlZA=='), wrappedVek('Y2lwaGVydGV4'))).toBe(true);
  });

  it('different kdf salt is detected', () => {
    const a = wrappedVek('Y2lwaGVydGV4');
    const b = { ...wrappedVek('Y2lwaGVydGV4'), kdf: { ...a.kdf, salt: 'b3RoZXItc2FsdA==' } };
    expect(remoteLooksChanged(a, b)).toBe(true);
  });
});
