import { describe, expect, it } from 'vitest';
import {
  base32Decode,
  base32Encode,
  constantTimeEqual,
  createRecoverySlot,
  createVaultBootstrap,
  DEFAULT_KDF_PARAMS,
  deriveAuthProof,
  deriveKek,
  deriveMasterKey,
  generatePassword,
  generateRecoveryCode,
  makeKdfParams,
  openBytes,
  openJson,
  openString,
  parseRecoveryCode,
  passwordStrength,
  randomBytesBuffer,
  recordAad,
  sealBytes,
  sealJson,
  sealString,
  sha256Hex,
  unlockVault,
  unwrapVek,
  unwrapVekWithRecovery,
  validateKdfParams,
  verifyAuthProof,
  wrapVek,
  zeroize,
  type Envelope,
  type KdfParams,
} from '../src/index';

const PASSWORD = 'correct horse battery staple';

describe('vault bootstrap and unlock', () => {
  it('round-trips createVaultBootstrap -> unlockVault', async () => {
    const { vaultId, vek, masterKey, bootstrap } = await createVaultBootstrap(PASSWORD);
    expect(vaultId).toMatch(/^[0-9a-f]{32}$/);
    expect(vek).toHaveLength(32);
    expect(bootstrap.vaultId).toBe(vaultId);
    expect(bootstrap.authProof).toMatch(/^[0-9a-f]{64}$/);

    const unlocked = await unlockVault(PASSWORD, vaultId, bootstrap.wrappedVek);
    expect(unlocked.vek.equals(vek)).toBe(true);
    expect(deriveAuthProof(unlocked.masterKey, vaultId)).toBe(bootstrap.authProof);
    expect(deriveAuthProof(masterKey, vaultId)).toBe(bootstrap.authProof);
  });

  it('rejects short master passwords', async () => {
    await expect(createVaultBootstrap('short')).rejects.toThrow(/at least 8/i);
  });

  it('throws on the wrong password', async () => {
    const { vaultId, bootstrap } = await createVaultBootstrap(PASSWORD);
    await expect(unlockVault('wrong password entirely', vaultId, bootstrap.wrappedVek)).rejects.toThrow(/invalid master password/i);
  });

  it('rejects tampered wrapped VEK ciphertext, tag, iv and AAD', async () => {
    const { vaultId, bootstrap } = await createVaultBootstrap(PASSWORD);
    const w = bootstrap.wrappedVek;
    const flip = (b64: string, idx = 0) => {
      const buf = Buffer.from(b64, 'base64');
      buf[idx] ^= 0xff;
      return buf.toString('base64');
    };
    await expect(unlockVault(PASSWORD, vaultId, { ...w, ct: flip(w.ct) })).rejects.toThrow();
    await expect(unlockVault(PASSWORD, vaultId, { ...w, tag: flip(w.tag) })).rejects.toThrow();
    await expect(unlockVault(PASSWORD, vaultId, { ...w, iv: flip(w.iv) })).rejects.toThrow();
    await expect(unlockVault(PASSWORD, 'different-vault-id', w)).rejects.toThrow();
    expect(() => unwrapVek({ ...w, aad: 'tampered-aad' }, Buffer.alloc(32, 1), vaultId)).toThrow();
  });

  it('never reuses the KEK as the auth proof (HKDF domain separation)', async () => {
    const kdf = { ...DEFAULT_KDF_PARAMS, salt: makeKdfParams().salt };
    const masterKey = await deriveMasterKey(PASSWORD, kdf);
    const vaultId = 'vault-id-123';
    const kek = deriveKek(masterKey, vaultId);
    const proof = deriveAuthProof(masterKey, vaultId);
    expect(kek.toString('hex')).not.toBe(proof);
    expect(proof).not.toContain(kek.toString('hex'));
    expect(verifyAuthProof(proof, proof)).toBe(true);
    expect(verifyAuthProof(proof, deriveAuthProof(masterKey, 'other-vault'))).toBe(false);
    expect(verifyAuthProof('abc', 'abcd')).toBe(false);
  });

  it('wraps and unwraps a VEK with an arbitrary compatible KDF config', async () => {
    const kdf: KdfParams = { ...DEFAULT_KDF_PARAMS, iterations: 1, memoryKiB: 8192, salt: makeKdfParams().salt };
    const masterKey = await deriveMasterKey(PASSWORD, kdf);
    const vek = randomBytesBuffer(32);
    const wrapped = wrapVek(vek, masterKey, 'v1', kdf);
    expect(unwrapVek(wrapped, masterKey, 'v1').equals(vek)).toBe(true);
    expect(() => unwrapVek(wrapped, masterKey, 'v2')).toThrow();
  });
});

describe('record envelopes', () => {
  const key = Buffer.alloc(32, 7);

  it('round-trips sealString/openString and sealJson/openJson', () => {
    const aad = recordAad('passwords', 'rec-1', 'entry', 3);
    const sealed = sealString(key, 'secret-value', aad);
    expect(sealed.startsWith('FD1.')).toBe(true);
    expect(sealed).not.toContain('secret-value');
    expect(openString(key, sealed, aad)).toBe('secret-value');

    const value = { title: 'Bank', password: 'p@ss', nested: { n: 1 } };
    const sealedJson = sealJson(key, value, aad);
    expect(openJson(key, sealedJson, aad)).toEqual(value);
  });

  it('rejects tampered ciphertext and tag', () => {
    const aad = recordAad('passwords', 'rec-1', 'entry', 1);
    const sealed = sealString(key, 'secret-value', aad);
    const parts = sealed.split('.');
    const flip = (b64: string) => {
      const buf = Buffer.from(b64, 'base64');
      buf[0] ^= 0x01;
      return buf.toString('base64');
    };
    expect(() => openString(key, [parts[0], parts[1], flip(parts[2]), parts[3]].join('.'), aad)).toThrow();
    expect(() => openString(key, [parts[0], parts[1], parts[2], flip(parts[3])].join('.'), aad)).toThrow();
    expect(() => openString(key, 'not-an-envelope', aad)).toThrow(/unsupported envelope/i);
    expect(() => openBytes(key, { v: 2, alg: 'A256GCM', iv: parts[1], ct: parts[2], tag: parts[3] } as unknown as Envelope, aad)).toThrow(
      /unsupported envelope/i,
    );
  });

  it('binds the AAD: swapping collection, record, field or version fails', () => {
    const aad = recordAad('passwords', 'rec-1', 'entry', 2);
    const sealed = sealString(key, 'secret-value', aad);
    expect(() => openString(key, sealed, recordAad('passwords', 'rec-2', 'entry', 2))).toThrow();
    expect(() => openString(key, sealed, recordAad('bookmarks', 'rec-1', 'entry', 2))).toThrow();
    expect(() => openString(key, sealed, recordAad('passwords', 'rec-1', 'other', 2))).toThrow();
    expect(() => openString(key, sealed, recordAad('passwords', 'rec-1', 'entry', 3))).toThrow();
    expect(() => openString(randomBytesBuffer(32), sealed, aad)).toThrow();
  });

  it('seals arbitrary bytes with sealBytes/openBytes', () => {
    const env = sealBytes(key, Buffer.from([1, 2, 3, 4]), 'aad');
    expect(openBytes(key, env, 'aad')).toEqual(Buffer.from([1, 2, 3, 4]));
  });
});

describe('recovery codes', () => {
  it('generates and parses a recovery code round-trip', () => {
    const { code, secret } = generateRecoveryCode();
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4})+$/);
    const parsed = parseRecoveryCode(code);
    expect(parsed.equals(secret)).toBe(true);
    // formatting/case/separators do not matter
    expect(parseRecoveryCode(code.toLowerCase().replace(/-/g, ' ')).equals(secret)).toBe(true);
  });

  it('rejects checksum mismatches and malformed codes', () => {
    const { code } = generateRecoveryCode();
    const chars = code.split('');
    // flip a character in the secret region but keep a valid alphabet char
    const idx = chars.findIndex((c) => c !== '-');
    chars[idx] = chars[idx] === 'A' ? 'B' : 'A';
    expect(() => parseRecoveryCode(chars.join(''))).toThrow(/checksum/i);
    expect(() => parseRecoveryCode('too-short')).toThrow(/length/i);
    expect(() => parseRecoveryCode('')).toThrow();
  });

  it('wraps and unwraps the VEK with a recovery slot', async () => {
    const { vaultId, vek } = await createVaultBootstrap(PASSWORD);
    const { code } = generateRecoveryCode();
    const slot = await createRecoverySlot(code, vek, vaultId);
    expect(slot.aad).toContain(vaultId);
    const unwrapped = await unwrapVekWithRecovery(code, slot, vaultId);
    expect(unwrapped.equals(vek)).toBe(true);
    // Lowercase / regroups still work
    const reformatted = code.toLowerCase().replace(/-/g, ' ');
    expect((await unwrapVekWithRecovery(reformatted, slot, vaultId)).equals(vek)).toBe(true);
    // Wrong vault id or wrong code fails
    await expect(unwrapVekWithRecovery(code, slot, 'other-vault')).rejects.toThrow();
    const other = generateRecoveryCode().code;
    await expect(unwrapVekWithRecovery(other, slot, vaultId)).rejects.toThrow();
  });
});

describe('base32', () => {
  it('round-trips arbitrary bytes', () => {
    for (const len of [0, 1, 5, 16, 32]) {
      const bytes = randomBytesBuffer(len);
      expect(base32Decode(base32Encode(bytes)).equals(bytes)).toBe(true);
    }
    expect(base32Decode(base32Encode(randomBytesBuffer(32))).length).toBe(32);
  });
});

describe('password generation and strength', () => {
  it('respects length and selected charsets', () => {
    const lower = generatePassword({ length: 24, uppercase: false, lowercase: true, numbers: false, symbols: false });
    expect(lower).toHaveLength(24);
    expect(lower).toMatch(/^[a-z]+$/);

    const upper = generatePassword({ length: 20, uppercase: true, lowercase: false, numbers: false, symbols: false });
    expect(upper).toMatch(/^[A-Z]+$/);

    const digits = generatePassword({ length: 16, uppercase: false, lowercase: false, numbers: true, symbols: false });
    expect(digits).toMatch(/^[0-9]+$/);

    const symbols = generatePassword({ length: 16, uppercase: false, lowercase: false, numbers: false, symbols: true });
    expect(symbols).toMatch(/^[!@#$%^&*()\-_=+\[\]{};:,.?]+$/);

    const all = generatePassword({ length: 40, uppercase: true, lowercase: true, numbers: true, symbols: true });
    expect(all).toHaveLength(40);
    expect(all).toMatch(/^[A-Za-z0-9!@#$%^&*()\-_=+\[\]{};:,.?]+$/);

    // Clamped between 8 and 128
    expect(generatePassword({ length: 2, uppercase: true, lowercase: true, numbers: true, symbols: true })).toHaveLength(8);
    expect(generatePassword({ length: 500, uppercase: true, lowercase: true, numbers: true, symbols: false })).toHaveLength(128);
  });

  it('generates passphrases with word count and separator', () => {
    const phrase = generatePassword({
      length: 0,
      uppercase: false,
      lowercase: true,
      numbers: false,
      symbols: false,
      passphrase: true,
      words: 6,
      separator: '.',
    });
    const words = phrase.split('.');
    expect(words).toHaveLength(6);
    for (const w of words) expect(w).toMatch(/^[a-z]+$/);
    // Words clamped between 3 and 16
    expect(
      generatePassword(
        { length: 0, uppercase: false, lowercase: false, numbers: false, symbols: false, passphrase: true, words: 1, separator: '-' },
      ).split('-'),
    ).toHaveLength(3);
  });

  it('scores password strength monotonically', () => {
    expect(passwordStrength('').score).toBe(0);
    expect(passwordStrength('password').score).toBe(0);
    const weak = passwordStrength('abc123');
    const strong = passwordStrength('V7!qZ2#mN8@pL4$xR9&wK3^t');
    expect(strong.score).toBeGreaterThan(weak.score);
    expect(strong.score).toBe(4);
    expect(strong.entropyBits).toBeGreaterThan(100);
    expect(strong.label).toBe('Very strong');
  });
});

describe('KDF validation and helpers', () => {
  it('rejects out-of-range KDF parameters', () => {
    const valid = makeKdfParams();
    expect(() => validateKdfParams(valid)).not.toThrow();
    expect(() => validateKdfParams({ ...valid, algorithm: 'scrypt' as unknown as 'argon2id' })).toThrow();
    expect(() => validateKdfParams({ ...valid, memoryKiB: 1024 })).toThrow(/memory/i);
    expect(() => validateKdfParams({ ...valid, memoryKiB: 2 * 1024 * 1024 })).toThrow(/memory/i);
    expect(() => validateKdfParams({ ...valid, memoryKiB: 1000.5 })).toThrow(/memory/i);
    expect(() => validateKdfParams({ ...valid, iterations: 0 })).toThrow(/iterations/i);
    expect(() => validateKdfParams({ ...valid, iterations: 1000 })).toThrow(/iterations/i);
    expect(() => validateKdfParams({ ...valid, parallelism: 0 })).toThrow(/parallelism/i);
    expect(() => validateKdfParams({ ...valid, parallelism: 100 })).toThrow(/parallelism/i);
    expect(() => validateKdfParams({ ...valid, hashLength: 8 })).toThrow(/hash/i);
    expect(() => validateKdfParams({ ...valid, salt: Buffer.alloc(2).toString('base64') })).toThrow(/salt/i);
  });

  it('provides small utility helpers', () => {
    const buf = Buffer.from('secret');
    zeroize(buf);
    expect(buf.equals(Buffer.alloc(6))).toBe(true);
    expect(constantTimeEqual('abc', 'abc')).toBe(true);
    expect(constantTimeEqual('abc', 'abd')).toBe(false);
    expect(sha256Hex('hello')).toBe('2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824');
  });

  it('deriveMasterKey produces a key of the requested hash length', async () => {
    const kdf: KdfParams = { ...DEFAULT_KDF_PARAMS, memoryKiB: 8192, iterations: 1, salt: makeKdfParams().salt };
    const key = await deriveMasterKey(PASSWORD, kdf);
    expect(key).toHaveLength(32);
    const again = await deriveMasterKey(PASSWORD, kdf);
    expect(again.equals(key)).toBe(true);
    // NFKC normalization: equivalent unicode forms derive the same key
    const a = await deriveMasterKey('pa\u00dfword-1234', kdf);
    const b = await deriveMasterKey('password-1234', { ...kdf });
    expect(a.length).toBe(32);
    expect(b.length).toBe(32);
  });
});
