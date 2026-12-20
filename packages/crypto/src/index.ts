// @feverdream/crypto — zero-knowledge vault cryptography.
//
// Key hierarchy (v1):
//   masterKey = Argon2id(NFKC(masterPassword), salt16, m=64MiB, t=3, p=1, 32B)
//   KEK       = HKDF-SHA256(masterKey, salt=vaultId, info="fd/v1/vault-unlock")
//   authProof = HKDF-SHA256(masterKey, salt=vaultId, info="fd/v1/auth")      (local only)
//   VEK       = random 32B (Vault Encryption Key; encrypts all record payloads)
//   wrappedVEK= AES-256-GCM(KEK, nonce12, VEK, AAD="fd/v1/wrap:v1:"+vaultId)
//   recovery  = random 256-bit code -> Argon2id -> second wrapped VEK slot
//
// Record payloads are sealed with VEK and AAD bound to collection/record/field/version.
// All binary envelopes are base64 strings prefixed with "FD1." for self-description.
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { argon2id } from 'hash-wasm';

export const CRYPTO_VERSION = 1;
export const ENVELOPE_PREFIX = 'FD1';

export interface KdfParams {
  algorithm: 'argon2id';
  memoryKiB: number;
  iterations: number;
  parallelism: number;
  hashLength: number;
  salt: string; // base64
}

export const DEFAULT_KDF_PARAMS: Omit<KdfParams, 'salt'> = {
  algorithm: 'argon2id',
  memoryKiB: 65536, // 64 MiB
  iterations: 3,
  parallelism: 1,
  hashLength: 32,
};

export const KDF_LIMITS = {
  maxMemoryKiB: 1024 * 1024, // 1 GiB
  minMemoryKiB: 8 * 1024,
  maxIterations: 64,
  minIterations: 1,
  maxParallelism: 8,
  minParallelism: 1,
};

export interface Envelope {
  v: number;
  alg: 'A256GCM';
  /** base64 12-byte nonce */
  iv: string;
  /** base64 ciphertext */
  ct: string;
  /** base64 16-byte auth tag */
  tag: string;
}

export interface WrappedKey {
  v: number;
  alg: 'A256GCM';
  kdf: KdfParams;
  /** base64 12-byte nonce */
  iv: string;
  /** base64 wrapped 32-byte VEK */
  ct: string;
  /** base64 auth tag */
  tag: string;
  aad: string;
}

export interface VaultBootstrap {
  vaultId: string;
  wrappedVek: WrappedKey;
  authProof: string; // hex
}

export interface RecoverySlot {
  kdf: KdfParams;
  iv: string;
  ct: string;
  tag: string;
  aad: string;
  createdAt: number;
}

const HKDF_UNLOCK_INFO = 'fd/v1/vault-unlock';
const HKDF_AUTH_INFO = 'fd/v1/auth';
const WRAP_AAD_PREFIX = 'fd/v1/wrap:v1:';
const RECOVERY_AAD_PREFIX = 'fd/v1/recovery:v1:';
const NONCE_LEN = 12;
const TAG_LEN = 16;

export function normalizePassword(password: string): Buffer {
  return Buffer.from(password.normalize('NFKC'), 'utf8');
}

export function zeroize(buf: Buffer | Uint8Array | null | undefined): void {
  if (!buf) return;
  try {
    buf.fill(0);
  } catch {
    /* ignore */
  }
}

export function randomBytesBuffer(n: number): Buffer {
  return randomBytes(n);
}

export function constantTimeEqual(a: Buffer | string, b: Buffer | string): boolean {
  const ba = typeof a === 'string' ? Buffer.from(a, 'utf8') : a;
  const bb = typeof b === 'string' ? Buffer.from(b, 'utf8') : b;
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

export function validateKdfParams(kdf: KdfParams): void {
  if (!kdf || kdf.algorithm !== 'argon2id') throw new Error('unsupported KDF algorithm');
  if (!Number.isInteger(kdf.memoryKiB) || kdf.memoryKiB < KDF_LIMITS.minMemoryKiB || kdf.memoryKiB > KDF_LIMITS.maxMemoryKiB) {
    throw new Error('invalid KDF memory parameter');
  }
  if (!Number.isInteger(kdf.iterations) || kdf.iterations < KDF_LIMITS.minIterations || kdf.iterations > KDF_LIMITS.maxIterations) {
    throw new Error('invalid KDF iterations parameter');
  }
  if (!Number.isInteger(kdf.parallelism) || kdf.parallelism < KDF_LIMITS.minParallelism || kdf.parallelism > KDF_LIMITS.maxParallelism) {
    throw new Error('invalid KDF parallelism parameter');
  }
  if (!Number.isInteger(kdf.hashLength) || kdf.hashLength < 16 || kdf.hashLength > 64) {
    throw new Error('invalid KDF hash length');
  }
  const salt = Buffer.from(kdf.salt, 'base64');
  if (salt.length < 8 || salt.length > 64) throw new Error('invalid KDF salt');
}

export async function deriveMasterKey(password: string, kdf: KdfParams): Promise<Buffer> {
  validateKdfParams(kdf);
  const salt = Buffer.from(kdf.salt, 'base64');
  const secret = normalizePassword(password);
  try {
    const result = await argon2id({
      password: secret,
      salt,
      parallelism: kdf.parallelism,
      iterations: kdf.iterations,
      memorySize: kdf.memoryKiB,
      hashLength: kdf.hashLength,
      outputType: 'binary',
    });
    return Buffer.from(result);
  } finally {
    zeroize(secret);
  }
}

export function hkdf32(ikm: Buffer, salt: Buffer | string, info: string): Buffer {
  const out = hkdfSync('sha256', ikm, typeof salt === 'string' ? Buffer.from(salt, 'utf8') : salt, Buffer.from(info, 'utf8'), 32);
  return Buffer.from(out);
}

export function deriveKek(masterKey: Buffer, vaultId: string): Buffer {
  return hkdf32(masterKey, vaultId, HKDF_UNLOCK_INFO);
}

export function deriveAuthProof(masterKey: Buffer, vaultId: string): string {
  return hkdf32(masterKey, vaultId, HKDF_AUTH_INFO).toString('hex');
}

export function sealBytes(key: Buffer, plaintext: Buffer, aad: string): Envelope {
  if (key.length !== 32) throw new Error('AES-256-GCM requires a 32-byte key');
  const iv = randomBytes(NONCE_LEN);
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_LEN });
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return { v: CRYPTO_VERSION, alg: 'A256GCM', iv: iv.toString('base64'), ct: ct.toString('base64'), tag: tag.toString('base64') };
}

export function openBytes(key: Buffer, env: Envelope, aad: string): Buffer {
  if (!env || env.v !== CRYPTO_VERSION || env.alg !== 'A256GCM') throw new Error('unsupported envelope');
  const iv = Buffer.from(env.iv, 'base64');
  const tag = Buffer.from(env.tag, 'base64');
  const ct = Buffer.from(env.ct, 'base64');
  if (iv.length !== NONCE_LEN || tag.length !== TAG_LEN) throw new Error('malformed envelope');
  const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_LEN });
  decipher.setAAD(Buffer.from(aad, 'utf8'));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]);
}

export function sealString(key: Buffer, plaintext: string, aad: string): string {
  const env = sealBytes(key, Buffer.from(plaintext, 'utf8'), aad);
  return `${ENVELOPE_PREFIX}.${env.iv}.${env.ct}.${env.tag}`;
}

export function openString(key: Buffer, envelope: string, aad: string): string {
  const parts = envelope.split('.');
  if (parts.length !== 4 || parts[0] !== ENVELOPE_PREFIX) throw new Error('unsupported envelope');
  const env: Envelope = { v: CRYPTO_VERSION, alg: 'A256GCM', iv: parts[1], ct: parts[2], tag: parts[3] };
  return openBytes(key, env, aad).toString('utf8');
}

export function sealJson<T>(key: Buffer, value: T, aad: string): string {
  return sealString(key, JSON.stringify(value), aad);
}

export function openJson<T>(key: Buffer, envelope: string, aad: string): T {
  return JSON.parse(openString(key, envelope, aad)) as T;
}

export function recordAad(collection: string, recordId: string, field: string, version: number): string {
  return `fd/v1:${collection}:${recordId}:${field}:${version}`;
}

export function wrapAad(vaultId: string): string {
  return `${WRAP_AAD_PREFIX}${vaultId}`;
}

export function recoveryAad(vaultId: string): string {
  return `${RECOVERY_AAD_PREFIX}${vaultId}`;
}

export function wrapVek(vek: Buffer, masterKey: Buffer, vaultId: string, kdf: KdfParams): WrappedKey {
  const kek = deriveKek(masterKey, vaultId);
  try {
    const aad = wrapAad(vaultId);
    const env = sealBytes(kek, vek, aad);
    return { ...env, kdf, aad };
  } finally {
    zeroize(kek);
  }
}

export function unwrapVek(wrapped: WrappedKey, masterKey: Buffer, vaultId: string): Buffer {
  const kek = deriveKek(masterKey, vaultId);
  try {
    const vek = openBytes(kek, wrapped, wrapAad(vaultId));
    if (vek.length !== 32) throw new Error('invalid VEK length');
    return vek;
  } finally {
    zeroize(kek);
  }
}

export function makeSalt(): string {
  return randomBytes(16).toString('base64');
}

export function makeVaultId(): string {
  return randomBytes(16).toString('hex');
}

export function makeKdfParams(salt?: string): KdfParams {
  return { ...DEFAULT_KDF_PARAMS, salt: salt ?? makeSalt() };
}

/** Create the bootstrap material for a new vault from a master password. */
export async function createVaultBootstrap(masterPassword: string): Promise<{ vaultId: string; vek: Buffer; masterKey: Buffer; bootstrap: VaultBootstrap }> {
  if (!masterPassword || masterPassword.length < 8) throw new Error('master password must be at least 8 characters');
  const vaultId = makeVaultId();
  const kdf = makeKdfParams();
  const masterKey = await deriveMasterKey(masterPassword, kdf);
  const authProof = deriveAuthProof(masterKey, vaultId);
  const vek = randomBytes(32);
  const wrappedVek = wrapVek(vek, masterKey, vaultId, kdf);
  return { vaultId, vek, masterKey, bootstrap: { vaultId, wrappedVek, authProof } };
}

/** Unlock: derive master key and unwrap VEK. Throws on wrong password or tampering. */
export async function unlockVault(masterPassword: string, vaultId: string, wrappedVek: WrappedKey): Promise<{ masterKey: Buffer; vek: Buffer }> {
  const masterKey = await deriveMasterKey(masterPassword, wrappedVek.kdf);
  try {
    const vek = unwrapVek(wrappedVek, masterKey, vaultId);
    return { masterKey, vek };
  } catch {
    zeroize(masterKey);
    throw new Error('invalid master password');
  }
}

// ---------------------------------------------------------------------------
// Recovery code: 256-bit random secret encoded as Crockford base32, grouped in
// 4-char blocks, with a 4-char SHA-256 checksum block.
// ---------------------------------------------------------------------------

const B32_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export function base32Encode(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32_ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(input: string): Buffer {
  const clean = input.toUpperCase().replace(/[^0-9A-HJKMNP-TV-Z]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = B32_ALPHABET.indexOf(ch);
    if (idx < 0) throw new Error('invalid recovery code character');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function recoveryChecksum(secret: Buffer): string {
  const hash = createHash('sha256').update(secret).digest();
  return base32Encode(hash.subarray(0, 4)).slice(0, 4);
}

export function generateRecoveryCode(): { code: string; secret: Buffer } {
  const secret = randomBytes(32);
  const raw = base32Encode(secret) + recoveryChecksum(secret); // 52 + 4 = 56 chars
  const groups: string[] = [];
  for (let i = 0; i < raw.length; i += 4) groups.push(raw.slice(i, i + 4));
  return { code: groups.join('-'), secret };
}

export function parseRecoveryCode(code: string): Buffer {
  const clean = code.toUpperCase().replace(/[^0-9A-HJKMNP-TV-Z]/g, '');
  if (clean.length !== 56) throw new Error('invalid recovery code length');
  const secretChars = clean.slice(0, 52);
  const checksum = clean.slice(52, 56);
  const secret = base32Decode(secretChars);
  if (secret.length !== 32) throw new Error('invalid recovery code');
  if (recoveryChecksum(secret) !== checksum) throw new Error('recovery code checksum mismatch');
  return secret;
}

export async function createRecoverySlot(code: string, vek: Buffer, vaultId: string): Promise<RecoverySlot> {
  const secret = parseRecoveryCode(code);
  const kdf = makeKdfParams();
  try {
    const key = await deriveMasterKey(base32Encode(secret), kdf);
    try {
      const env = sealBytes(key, vek, recoveryAad(vaultId));
      return { kdf, iv: env.iv, ct: env.ct, tag: env.tag, aad: recoveryAad(vaultId), createdAt: Date.now() };
    } finally {
      zeroize(key);
    }
  } finally {
    zeroize(secret);
  }
}

export async function unwrapVekWithRecovery(code: string, slot: RecoverySlot, vaultId: string): Promise<Buffer> {
  const secret = parseRecoveryCode(code);
  try {
    // The recovery KDF derives from the normalized base32 secret (not the user's
    // formatted code) so grouping/case/typos in separators do not matter.
    const normalized = base32Encode(secret);
    const key = await deriveMasterKey(normalized, slot.kdf);
    try {
      const env: Envelope = { v: CRYPTO_VERSION, alg: 'A256GCM', iv: slot.iv, ct: slot.ct, tag: slot.tag };
      const vek = openBytes(key, env, recoveryAad(vaultId));
      if (vek.length !== 32) throw new Error('invalid VEK length');
      return vek;
    } finally {
      zeroize(key);
    }
  } finally {
    zeroize(secret);
  }
}

// ---------------------------------------------------------------------------
// Password generator
// ---------------------------------------------------------------------------

export interface PasswordGenOptions {
  length: number;
  uppercase: boolean;
  lowercase: boolean;
  numbers: boolean;
  symbols: boolean;
  passphrase?: boolean;
  words?: number;
  separator?: string;
}

const WORDS = `amber anchor apple arrow atlas aurora autumn badge bamboo beacon berry blaze bloom bolt breeze bridge bronze cactus canyon cedar cherry cipher clover cobalt comet coral cosmos crimson crystal dawn delta desert drift ember emerald eclipse falcon feather fern flame flint forest fossil frost galaxy garden glacier glimmer granite harbor hazel heron honey horizon indigo ivory jade jasmine jewel journey jungle kettle lagoon lantern laurel legend lemon lilac linen lotus lunar magnet mango maple marble meadow melody meteor mint mirror mist mosaic mountain nebula nectar nickel night noble north nova oasis ocean olive onyx opal orbit orchid otter oyster pebble pegasus pepper petal phoenix pine pixel planet plum polar pounce prism pulse quartz quest quill radar raven reef ripple river robin rocket ruby saffron sage sable sapphire scarlet shadow shell silver sky solar spark sparrow spice spiral spruce star steam stone storm summit sunrise swift tempest thorn thunder tiger timber topaz torch trail tulip tundra twilight umber unicorn valley velvet venture vertex violet vivid vortex voyage walnut wave willow window winter wolf zephyr zinc`.split(/\s+/);

const AMBIGUOUS_SYMBOLS = new Set(['|', '`', 'I', 'l', '1', 'O', '0']);

function pickRandom<T>(arr: T[]): T {
  return arr[randomBytes(4).readUInt32BE(0) % arr.length];
}

export function generatePassword(opts: PasswordGenOptions): string {
  if (opts.passphrase) {
    const words = Math.min(16, Math.max(3, opts.words ?? 5));
    const picks: string[] = [];
    for (let i = 0; i < words; i++) picks.push(pickRandom(WORDS));
    return picks.join(opts.separator ?? '-');
  }
  const length = Math.min(128, Math.max(8, opts.length || 20));
  let charset = '';
  if (opts.lowercase) charset += 'abcdefghijkmnopqrstuvwxyz';
  if (opts.uppercase) charset += 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  if (opts.numbers) charset += '23456789';
  if (opts.symbols) charset += '!@#$%^&*()-_=+[]{};:,.?';
  if (!charset) charset = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = randomBytes(length * 2);
  let out = '';
  for (let i = 0; i < length; i++) {
    const n = bytes.readUInt16BE((i * 2) % (bytes.length - 1));
    out += charset[n % charset.length];
  }
  return out;
}

export function passwordStrength(password: string): { score: 0 | 1 | 2 | 3 | 4; label: string; entropyBits: number } {
  if (!password) return { score: 0, label: 'Empty', entropyBits: 0 };
  let pool = 0;
  if (/[a-z]/.test(password)) pool += 26;
  if (/[A-Z]/.test(password)) pool += 26;
  if (/[0-9]/.test(password)) pool += 10;
  if (/[^a-zA-Z0-9]/.test(password)) pool += 33;
  const unique = new Set(password).size;
  const entropyBits = Math.round(password.length * Math.log2(Math.max(2, pool)) * Math.min(1, unique / Math.max(4, password.length * 0.5)));
  let score: 0 | 1 | 2 | 3 | 4 = 0;
  if (entropyBits >= 40) score = 1;
  if (entropyBits >= 60) score = 2;
  if (entropyBits >= 80) score = 3;
  if (entropyBits >= 100) score = 4;
  const labels = ['Very weak', 'Weak', 'Fair', 'Strong', 'Very strong'];
  return { score, label: labels[score], entropyBits };
}

export function sha256Hex(input: string | Buffer): string {
  return createHash('sha256').update(input).digest('hex');
}

/** Constant-time verification of a candidate password against stored auth proof. */
export function verifyAuthProof(candidateProof: string, storedProof: string): boolean {
  return constantTimeEqual(candidateProof, storedProof);
}

export { NONCE_LEN, TAG_LEN, AMBIGUOUS_SYMBOLS };
