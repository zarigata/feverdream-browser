// Credential vault service: master-password derived keys, VEK-encrypted records
// in SQLite, optional OS keychain session cache, recovery codes and CSV I/O.
// No top-level Electron import so the service runs in plain Node tests.
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { rustCore } from './rust-core';
import {
  base32Encode,
  createRecoverySlot,
  createVaultBootstrap,
  deriveMasterKey,
  generateRecoveryCode,
  generatePassword,
  makeKdfParams,
  openJson,
  openString,
  recordAad,
  sealJson,
  sealString,
  sha256Hex,
  unwrapVekWithRecovery,
  unlockVault,
  deriveAuthProof,
  wrapVek,
  zeroize,
  parseRecoveryCode,
  type RecoverySlot,
  type WrappedKey,
} from '@feverdream/crypto';
import type { AppContext, VaultServiceContract } from './contracts';
import type { VaultRecord } from './db';
import type { ImportSummary, PasswordGeneratorOptions, VaultEntry, VaultEntrySummary, VaultStatus } from '../shared/types';
import { domainOf } from '../shared/url';
import { log } from './logger';

export interface VaultMeta {
  schema: 1;
  vaultId: string;
  wrappedVek: WrappedKey;
  authProof: string;
  recovery: RecoverySlot | null;
  createdAt: number;
  updatedAt: number;
}

interface StoredEntryPayload {
  title: string;
  username: string;
  password: string;
  url: string;
  notes?: string;
  totpSecret?: string;
  folder?: string;
  createdAt: number;
  updatedAt: number;
}

const SESSION_CACHE_FILE = 'session.vaultkey';
const SESSION_MAX_AGE_MS = 12 * 60 * 60 * 1000; // 12 hours

interface SafeStorageLike {
  isEncryptionAvailable?: () => boolean;
  isAsyncEncryptionAvailable?: () => boolean;
  encryptStringAsync?: (plain: string) => Promise<Buffer>;
  decryptStringAsync?: (encrypted: Buffer) => Promise<string>;
  getSelectedStorageBackend?: () => string;
}

/** Lazily resolve Electron's safeStorage; returns null in plain Node/tests. */
export async function getSafeStorage(): Promise<SafeStorageLike | null> {
  try {
    const electron = (await import('electron')) as unknown as { safeStorage?: SafeStorageLike };
    return electron?.safeStorage ?? null;
  } catch {
    return null;
  }
}

export async function isKeychainAvailable(): Promise<boolean> {
  const ss = await getSafeStorage();
  if (!ss) return false;
  try {
    if (typeof ss.isAsyncEncryptionAvailable === 'function') {
      if (!ss.isAsyncEncryptionAvailable()) return false;
    } else if (typeof ss.isEncryptionAvailable === 'function') {
      if (!ss.isEncryptionAvailable()) return false;
    } else {
      return false;
    }
    if (typeof ss.getSelectedStorageBackend === 'function') {
      // On Linux `basic_text` provides no real protection; never cache secrets with it.
      const backend = ss.getSelectedStorageBackend();
      if (backend === 'basic_text') return false;
    }
    return typeof ss.encryptStringAsync === 'function' && typeof ss.decryptStringAsync === 'function';
  } catch {
    return false;
  }
}

function cloneMeta(meta: VaultMeta): VaultMeta {
  return JSON.parse(JSON.stringify(meta)) as VaultMeta;
}

function isValidMeta(raw: unknown): raw is VaultMeta {
  if (!raw || typeof raw !== 'object') return false;
  const m = raw as Partial<VaultMeta>;
  return (
    m.schema === 1 &&
    typeof m.vaultId === 'string' &&
    !!m.wrappedVek &&
    typeof m.wrappedVek.ct === 'string' &&
    typeof m.wrappedVek.kdf?.salt === 'string' &&
    typeof m.authProof === 'string'
  );
}

// ---------------------------------------------------------------------------
// CSV helpers (RFC 4180-ish: quoted fields, escaped quotes, CRLF/LF)
// ---------------------------------------------------------------------------

export function parseCsv(csv: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let i = 0;
  // Strip UTF-8 BOM
  if (csv.charCodeAt(0) === 0xfeff) i = 1;
  for (; i < csv.length; i++) {
    const ch = csv[i];
    if (inQuotes) {
      if (ch === '"') {
        if (csv[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && csv[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    if (row.length > 1 || row[0] !== '') rows.push(row);
  }
  return rows;
}

export function csvEscape(value: string | undefined | null): string {
  const s = value ?? '';
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

interface CsvMapping {
  title: number;
  url: number;
  username: number;
  password: number;
  notes: number;
  folder: number;
  totp: number;
}

const CSV_HEADER_ALIASES: Record<keyof CsvMapping, string[]> = {
  title: ['name', 'title', 'account', 'item name'],
  url: ['url', 'login_uri', 'website', 'web site', 'uri', 'link'],
  username: ['username', 'login_username', 'user name', 'login', 'email', 'user'],
  password: ['password', 'login_password', 'pass'],
  notes: ['note', 'notes', 'comment', 'comments'],
  folder: ['folder', 'grouping', 'group', 'collection'],
  totp: ['totp', 'otpauth', 'login_totp', 'two-factor secret', '2fa'],
};

function mapHeaders(header: string[]): CsvMapping | null {
  const norm = header.map((h) => h.trim().toLowerCase().replace(/^\ufeff/, ''));
  const find = (keys: string[]): number => norm.findIndex((h) => keys.includes(h));
  const mapping: CsvMapping = {
    title: find(CSV_HEADER_ALIASES.title),
    url: find(CSV_HEADER_ALIASES.url),
    username: find(CSV_HEADER_ALIASES.username),
    password: find(CSV_HEADER_ALIASES.password),
    notes: find(CSV_HEADER_ALIASES.notes),
    folder: find(CSV_HEADER_ALIASES.folder),
    totp: find(CSV_HEADER_ALIASES.totp),
  };
  if (mapping.password < 0 && mapping.username < 0 && mapping.url < 0) return null;
  return mapping;
}

// ---------------------------------------------------------------------------

export class VaultServiceImpl implements VaultServiceContract {
  private metaPath: string;
  private meta: VaultMeta | null = null;
  private vek: Buffer | null = null;
  private unlocked = false;
  private lastUnlockError: string | null = null;
  private autoLockTimer: ReturnType<typeof setTimeout> | null = null;
  private lastActivity = 0;
  private keychain = false;
  private deviceIdCache: string | null = null;
  private clipboardClearTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private clipboardHandle: { writeText?: (s: string) => void; readText?: () => string } | null = null;

  constructor(
    private readonly ctx: AppContext,
    metaPath?: string,
  ) {
    this.metaPath = metaPath ?? path.join(path.dirname(ctx.settingsPath), 'vault.meta.json');
  }

  // ---- lifecycle ---------------------------------------------------------

  async init(): Promise<void> {
    this.meta = this.loadMeta();
    this.keychain = await isKeychainAvailable();
    if (this.meta && this.keychain) {
      await this.restoreSession();
    }
    if (this.unlocked) this.armAutoLock();
  }

  private loadMeta(): VaultMeta | null {
    try {
      if (!fs.existsSync(this.metaPath)) return null;
      const raw = JSON.parse(fs.readFileSync(this.metaPath, 'utf8')) as unknown;
      if (!isValidMeta(raw)) return null;
      return {
        schema: 1,
        vaultId: raw.vaultId,
        wrappedVek: raw.wrappedVek,
        authProof: raw.authProof,
        recovery: raw.recovery ?? null,
        createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : Date.now(),
        updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : Date.now(),
      };
    } catch (err) {
      log.warn('[vault] failed to read vault meta:', (err as Error).message);
      return null;
    }
  }

  private writeMeta(meta: VaultMeta): void {
    const dir = path.dirname(this.metaPath);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${this.metaPath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    fs.writeFileSync(tmp, JSON.stringify(meta, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, this.metaPath);
    this.meta = meta;
  }

  private sessionCachePath(): string {
    return path.join(path.dirname(this.metaPath), SESSION_CACHE_FILE);
  }

  private sessionCacheFingerprint(meta: VaultMeta): string {
    return sha256Hex(JSON.stringify({ vaultId: meta.vaultId, wrapped: meta.wrappedVek, proof: meta.authProof }));
  }

  private async writeSessionCache(meta: VaultMeta): Promise<void> {
    if (!this.vek || !this.keychain) return;
    const ss = await getSafeStorage();
    if (!ss?.encryptStringAsync) return;
    try {
      const payload = JSON.stringify({
        fingerprint: this.sessionCacheFingerprint(meta),
        vek: this.vek.toString('base64'),
        cachedAt: Date.now(),
      });
      const encrypted = await ss.encryptStringAsync(payload);
      fs.mkdirSync(path.dirname(this.sessionCachePath()), { recursive: true });
      fs.writeFileSync(this.sessionCachePath(), encrypted, { mode: 0o600 });
    } catch (err) {
      log.warn('[vault] session cache write failed:', (err as Error).message);
      this.deleteSessionCache();
    }
  }

  private async restoreSession(): Promise<void> {
    if (!this.meta || !this.keychain) return;
    const ss = await getSafeStorage();
    if (!ss?.decryptStringAsync) return;
    try {
      const cachePath = this.sessionCachePath();
      if (!fs.existsSync(cachePath)) return;
      const encrypted = fs.readFileSync(cachePath);
      const plain = await ss.decryptStringAsync(encrypted);
      const payload = JSON.parse(plain) as { fingerprint?: string; vek?: string; cachedAt?: number };
      if (!payload.fingerprint || payload.fingerprint !== this.sessionCacheFingerprint(this.meta)) return;
      if (!payload.cachedAt || Date.now() - payload.cachedAt > SESSION_MAX_AGE_MS) return;
      const vek = Buffer.from(payload.vek ?? '', 'base64');
      if (vek.length !== 32) return;
      this.vek = vek;
      this.unlocked = true;
      this.lastUnlockError = null;
      this.lastActivity = Date.now();
    } catch {
      // Cache is best-effort: a failed decrypt simply leaves the vault locked.
      this.deleteSessionCache();
    }
  }

  private deleteSessionCache(): void {
    try {
      const cachePath = this.sessionCachePath();
      if (fs.existsSync(cachePath)) fs.unlinkSync(cachePath);
    } catch {
      /* ignore */
    }
  }

  // ---- status / auto-lock ------------------------------------------------

  status(): VaultStatus {
    // Always look at disk: another process or the sync service may have written
    // the metadata file (e.g. second-device bootstrap).
    const meta = this.loadMeta();
    let entryCount = 0;
    if (meta) {
      try {
        const row = this.ctx.db.get<{ count: number }>(
          "SELECT COUNT(*) AS count FROM vault_records WHERE collection = 'passwords' AND deleted = 0",
        );
        entryCount = Number(row?.count ?? 0);
      } catch {
        entryCount = 0;
      }
    }
    return {
      initialized: !!meta,
      locked: !this.unlocked,
      unlocked: this.unlocked,
      entryCount,
      hasRecovery: !!meta?.recovery,
      autoLockMinutes: this.ctx.settings.get().vaultAutoLockMinutes,
      keychainAvailable: this.keychain,
      lastUnlockError: this.lastUnlockError,
    };
  }

  private armAutoLock(): void {
    if (this.autoLockTimer) {
      clearTimeout(this.autoLockTimer);
      this.autoLockTimer = null;
    }
    if (!this.unlocked) return;
    const minutes = this.ctx.settings.get().vaultAutoLockMinutes;
    if (!minutes || minutes <= 0) return;
    this.lastActivity = Date.now();
    this.autoLockTimer = setTimeout(() => {
      this.autoLockTimer = null;
      if (!this.unlocked) return;
      const limitMs = this.ctx.settings.get().vaultAutoLockMinutes * 60_000;
      const idle = Date.now() - this.lastActivity;
      if (limitMs > 0 && idle < limitMs) {
        // Activity happened recently: restart for the remainder.
        this.autoLockTimer = setTimeout(() => {
          this.autoLockTimer = null;
          void this.lock();
        }, Math.max(1000, limitMs - idle));
        if (typeof this.autoLockTimer.unref === 'function') this.autoLockTimer.unref();
        return;
      }
      void this.lock();
    }, minutes * 60_000);
    if (typeof this.autoLockTimer.unref === 'function') this.autoLockTimer.unref();
  }

  /** Resets the inactivity timer (called on renderer interactions / sensitive ops). */
  touchActivity(): void {
    this.lastActivity = Date.now();
    if (!this.unlocked) return;
    const minutes = this.ctx.settings.get().vaultAutoLockMinutes;
    if (!minutes || minutes <= 0) return;
    if (this.autoLockTimer) {
      clearTimeout(this.autoLockTimer);
      this.autoLockTimer = null;
    }
    this.autoLockTimer = setTimeout(() => {
      this.autoLockTimer = null;
      void this.lock();
    }, minutes * 60_000);
    if (typeof this.autoLockTimer.unref === 'function') this.autoLockTimer.unref();
  }

  lockNow(): void {
    void this.lock();
  }

  async lock(): Promise<void> {
    zeroize(this.vek);
    this.vek = null;
    this.unlocked = false;
    if (this.autoLockTimer) {
      clearTimeout(this.autoLockTimer);
      this.autoLockTimer = null;
    }
    // A locked vault must not leave copied secrets on the clipboard.
    for (const timer of this.clipboardClearTimers.values()) clearTimeout(timer);
    this.clipboardClearTimers.clear();
    try {
      if (this.clipboardHandle?.readText?.()) this.clipboardHandle.writeText!('');
    } catch {
      /* ignore */
    }
    this.clipboardHandle = null;
    this.deleteSessionCache();
    this.ctx.bus.emit('vault:locked', {});
    this.ctx.bus.emit('vault:changed', {});
  }

  async setAutoLock(minutes: number): Promise<void> {
    const safe = Number.isFinite(minutes) && minutes >= 0 ? Math.floor(minutes) : 0;
    this.ctx.settings.set({ vaultAutoLockMinutes: safe });
    this.touchActivity();
  }

  // ---- unlock / init / recovery -----------------------------------------

  async initVault(masterPassword: string): Promise<{ recoveryCode: string }> {
    if (this.meta ?? this.loadMeta()) throw new Error('Vault is already initialized');
    if (!masterPassword || masterPassword.length < 8) throw new Error('master password must be at least 8 characters');
    let vaultId: string;
    let vek: Buffer;
    let wrappedVek: WrappedKey;
    let authProof: string;
    const core = rustCore();
    if (core) {
      try {
        // Rust-first bootstrap: derive master key, auth proof, and wrapped
        // VEK natively; randomness (vaultId, VEK, nonce) stays in TS.
        const kdf = makeKdfParams();
        vaultId = randomBytes(16).toString('hex');
        const masterKeyHex = core.deriveMasterKey(
          masterPassword, kdf.algorithm, kdf.memoryKiB, kdf.iterations,
          kdf.parallelism, kdf.hashLength, kdf.salt,
        );
        authProof = core.deriveAuthProof(masterKeyHex, vaultId);
        vek = randomBytes(32);
        const env = JSON.parse(core.wrapVek(vek.toString('hex'), masterKeyHex, vaultId, randomBytes(12).toString('hex')));
        wrappedVek = { ...env, kdf, aad: `fd/v1/wrap:v1:${vaultId}` };
      } catch (err) {
        console.warn('[vault] rust initVault failed, falling back to TS:', (err as Error).message);
        const built = await createVaultBootstrap(masterPassword);
        vaultId = built.vaultId; vek = built.vek;
        wrappedVek = built.bootstrap.wrappedVek; authProof = built.bootstrap.authProof;
      }
    } else {
      const built = await createVaultBootstrap(masterPassword);
      vaultId = built.vaultId; vek = built.vek;
      wrappedVek = built.bootstrap.wrappedVek; authProof = built.bootstrap.authProof;
    }
    const bootstrap = { wrappedVek, authProof };
    const { code: recoveryCode } = generateRecoveryCode();
    const recovery = await createRecoverySlot(recoveryCode, vek, vaultId);
    const now = Date.now();
    const meta: VaultMeta = {
      schema: 1,
      vaultId,
      wrappedVek: bootstrap.wrappedVek,
      authProof: bootstrap.authProof,
      recovery,
      createdAt: now,
      updatedAt: now,
    };
    this.writeMeta(meta);
    this.vek = vek;
    this.unlocked = true;
    this.lastUnlockError = null;
    this.lastActivity = now;
    await this.writeSessionCache(meta);
    this.armAutoLock();
    this.markDirty();
    this.ctx.bus.emit('vault:changed', {});
    return { recoveryCode };
  }

  async unlock(masterPassword: string): Promise<VaultStatus> {
    const meta = this.meta ?? this.loadMeta();
    if (!meta) throw new Error('Vault is not initialized');
    if (!masterPassword) {
      this.lastUnlockError = 'Invalid master password';
      throw new Error('Invalid master password');
    }
    try {
      let vek: Buffer;
      const core = rustCore();
      if (core) {
        try {
          // Rust-first: derive the master key and unwrap the VEK natively.
          // Falls back to the TS unlockVault on any error (e.g. wrong password
          // still surfaces as the same Invalid master password below).
          const masterKeyHex = core.deriveMasterKey(
            masterPassword, meta.wrappedVek.kdf.algorithm,
            meta.wrappedVek.kdf.memoryKiB, meta.wrappedVek.kdf.iterations,
            meta.wrappedVek.kdf.parallelism, meta.wrappedVek.kdf.hashLength,
            meta.wrappedVek.kdf.salt,
          );
          vek = Buffer.from(core.unwrapVek(JSON.stringify(meta.wrappedVek), masterKeyHex, meta.vaultId), 'hex');
        } catch {
          vek = (await unlockVault(masterPassword, meta.vaultId, meta.wrappedVek)).vek;
        }
      } else {
        vek = (await unlockVault(masterPassword, meta.vaultId, meta.wrappedVek)).vek;
      }
      zeroize(this.vek);
      this.vek = vek;
      this.unlocked = true;
      this.lastUnlockError = null;
      this.lastActivity = Date.now();
      this.meta = meta;
      await this.writeSessionCache(meta);
      this.armAutoLock();
      this.ctx.bus.emit('vault:unlocked', { vaultId: meta.vaultId });
      this.ctx.bus.emit('vault:changed', {});
      return this.status();
    } catch {
      this.lastUnlockError = 'Invalid master password';
      throw new Error('Invalid master password');
    }
  }

  /**
   * Derive a master key, preferring the Rust Argon2id implementation.
   * Falls back to the async TS implementation if the native addon is
   * unavailable or errors. Both call sites are already async, so the
   * blocking native call matches existing behavior.
   */
  private async deriveMasterKeyRustFirst(password: string, kdf: ReturnType<typeof makeKdfParams>): Promise<Buffer> {
    const core = rustCore();
    if (core) {
      try {
        const hex = core.deriveMasterKey(
          password,
          kdf.algorithm,
          kdf.memoryKiB,
          kdf.iterations,
          kdf.parallelism,
          kdf.hashLength,
          kdf.salt,
        );
        return Buffer.from(hex, 'hex');
      } catch (err) {
        console.warn('[vault] rust deriveMasterKey failed, falling back to TS:', (err as Error).message);
      }
    }
    return deriveMasterKey(password, kdf);
  }

  /** Derive the auth proof, preferring the Rust HKDF implementation. */
  private deriveAuthProofRustFirst(masterKey: Buffer, vaultId: string): string {
    const core = rustCore();
    if (core) {
      try {
        return core.deriveAuthProof(masterKey.toString('hex'), vaultId);
      } catch (err) {
        console.warn('[vault] rust deriveAuthProof failed, falling back to TS:', (err as Error).message);
      }
    }
    return deriveAuthProof(masterKey, vaultId);
  }

  async recover(recoveryCode: string, newPassword: string): Promise<void> {
    const meta = this.meta ?? this.loadMeta();
    if (!meta) throw new Error('Vault is not initialized');
    if (!meta.recovery) throw new Error('No recovery code is configured for this vault');
    if (!newPassword || newPassword.length < 8) throw new Error('master password must be at least 8 characters');
    // Validates the checksum/format of the code before touching keys.
    // Rust-first when the native addon is available; TS fallback otherwise.
    const core = rustCore();
    if (core) {
      try {
        core.parseRecoveryCode(recoveryCode);
      } catch (err) {
        console.warn('[vault] rust parseRecoveryCode failed, falling back to TS:', (err as Error).message);
        parseRecoveryCode(recoveryCode);
      }
    } else {
      parseRecoveryCode(recoveryCode);
    }
    let vek: Buffer;
    if (core) {
      try {
        // Rust-first recovery unwrap: parse code, derive Argon2id key from
        // the normalized base32 secret, open the slot envelope as bytes.
        const secretHex = core.parseRecoveryCode(recoveryCode);
        const normalizedB32 = base32Encode(Buffer.from(secretHex, 'hex'));
        const kdf = meta.recovery.kdf;
        const keyHex = core.deriveMasterKey(
          normalizedB32, kdf.algorithm, kdf.memoryKiB, kdf.iterations,
          kdf.parallelism, kdf.hashLength, kdf.salt,
        );
        const fd1 = `FD1.${meta.recovery.iv}.${meta.recovery.ct}.${meta.recovery.tag}`;
        vek = Buffer.from(core.openBytesHex(keyHex, fd1, meta.recovery.aad), 'hex');
      } catch (err) {
        console.warn('[vault] rust recovery unwrap failed, falling back to TS:', (err as Error).message);
        vek = await unwrapVekWithRecovery(recoveryCode, meta.recovery, meta.vaultId);
      }
    } else {
      vek = await unwrapVekWithRecovery(recoveryCode, meta.recovery, meta.vaultId);
    }
    const kdf = makeKdfParams();
    const masterKey = await this.deriveMasterKeyRustFirst(newPassword, kdf);
    try {
      const wrappedVek = wrapVek(vek, masterKey, meta.vaultId, kdf);
      const authProof = this.deriveAuthProofRustFirst(masterKey, meta.vaultId);
      const next: VaultMeta = {
        ...cloneMeta(meta),
        wrappedVek,
        authProof,
        recovery: null,
        updatedAt: Date.now(),
      };
      this.writeMeta(next);
      zeroize(this.vek);
      this.vek = vek;
      this.unlocked = true;
      this.lastUnlockError = null;
      this.lastActivity = Date.now();
      await this.writeSessionCache(next);
      this.armAutoLock();
      this.markDirty();
      this.ctx.bus.emit('vault:changed', {});
    } finally {
      zeroize(masterKey);
    }
  }

  async changePassword(current: string, next: string): Promise<void> {
    const meta = this.meta ?? this.loadMeta();
    if (!meta) throw new Error('Vault is not initialized');
    if (!next || next.length < 8) throw new Error('master password must be at least 8 characters');
    // Verify current password by unwrapping; throws on mismatch.
    const { vek, masterKey } = await unlockVault(current, meta.vaultId, meta.wrappedVek);
    zeroize(masterKey);
    try {
      const kdf = makeKdfParams();
      const newMasterKey = await this.deriveMasterKeyRustFirst(next, kdf);
      try {
        const wrappedVek = wrapVek(vek, newMasterKey, meta.vaultId, kdf);
        const authProof = this.deriveAuthProofRustFirst(newMasterKey, meta.vaultId);
        const updated: VaultMeta = { ...cloneMeta(meta), wrappedVek, authProof, updatedAt: Date.now() };
        this.writeMeta(updated);
        if (!this.unlocked || !this.vek) {
          this.vek = vek;
          this.unlocked = true;
        } else {
          zeroize(vek);
        }
        this.lastUnlockError = null;
        await this.writeSessionCache(updated);
        this.armAutoLock();
        this.markDirty();
        this.ctx.bus.emit('vault:changed', {});
      } finally {
        zeroize(newMasterKey);
      }
    } catch (err) {
      zeroize(vek);
      throw err;
    }
  }

  /** Replaces the wrapped VEK/auth proof from a remote vault meta (second-device setup). */
  async adoptMeta(meta: VaultMeta): Promise<void> {
    if (!isValidMeta(meta)) throw new Error('Invalid vault meta');
    this.writeMeta(meta);
    await this.lock();
    this.meta = meta;
  }

  // ---- device id / dirty marking ----------------------------------------

  private deviceId(): string {
    if (this.deviceIdCache) return this.deviceIdCache;
    const existing = this.ctx.db.get<{ value: string }>("SELECT value FROM sync_meta WHERE key = 'sync.deviceId'");
    if (existing?.value) {
      this.deviceIdCache = existing.value;
      return existing.value;
    }
    const id = randomUUID();
    this.ctx.db.run("INSERT OR REPLACE INTO sync_meta(key, value) VALUES('sync.deviceId', ?)", id);
    this.deviceIdCache = id;
    return id;
  }

  private nextLocalCounter(): number {
    const row = this.ctx.db.get<{ value: string }>("SELECT value FROM sync_meta WHERE key = 'sync.localCounter'");
    const next = (row ? Number(row.value) || 0 : 0) + 1;
    this.ctx.db.run("INSERT OR REPLACE INTO sync_meta(key, value) VALUES('sync.localCounter', ?)", String(next));
    return next;
  }

  /** Clone an existing clock vector and bump this device's counter. */
  private clockFrom(rawClock: string | null | undefined): Record<string, number> {
    const clock: Record<string, number> = {};
    if (rawClock) {
      try {
        const parsed = JSON.parse(rawClock) as Record<string, unknown>;
        for (const [deviceId, value] of Object.entries(parsed)) {
          if (typeof value === 'number' && Number.isFinite(value) && value > 0) clock[deviceId] = Math.floor(value);
        }
      } catch {
        /* start from an empty vector */
      }
    }
    const deviceId = this.deviceId();
    clock[deviceId] = Math.max(clock[deviceId] ?? 0, this.nextLocalCounter());
    return clock;
  }

  private static canonicalClock(clock: Record<string, number>): string {
    const sorted: Record<string, number> = {};
    for (const key of Object.keys(clock).sort()) sorted[key] = clock[key];
    return JSON.stringify(sorted);
  }

  /** Marks the password collection dirty for sync (bumps the pending counter). */
  private markDirty(): void {
    try {
      const row = this.ctx.db.get<{ value: string }>("SELECT value FROM sync_meta WHERE key = 'sync.pending'");
      const next = (row ? Number(row.value) || 0 : 0) + 1;
      this.ctx.db.run("INSERT OR REPLACE INTO sync_meta(key, value) VALUES('sync.pending', ?)", String(next));
    } catch {
      /* table may be missing in odd test harnesses */
    }
  }

  // ---- records -----------------------------------------------------------

  private requireVek(): Buffer {
    if (!this.unlocked || !this.vek) throw new Error('vault locked');
    return this.vek;
  }

  private entryAad(recordId: string, version: number): string {
    return recordAad('passwords', recordId, 'entry', version);
  }

  private decryptEntry(row: VaultRecord): VaultEntry | null {
    if (!this.vek || row.deleted) return null;
    let payload: StoredEntryPayload;
    try {
      payload = openJson<StoredEntryPayload>(this.vek, row.ciphertext, this.entryAad(row.recordId, row.version));
    } catch {
      // Conflict copies produced by sync-core keep the loser's ciphertext, which
      // was sealed under the original recordId's AAD. Try that binding too.
      const conflictIdx = row.recordId.indexOf('-conflict-');
      if (conflictIdx <= 0) {
        log.warn('[vault] failed to decrypt entry');
        return null;
      }
      try {
        payload = openJson<StoredEntryPayload>(
          this.vek,
          row.ciphertext,
          this.entryAad(row.recordId.slice(0, conflictIdx), row.version),
        );
      } catch (err) {
        log.warn('[vault] failed to decrypt entry:', (err as Error).message);
        return null;
      }
    }
    try {
      const isConflictCopy = row.recordId.includes('-conflict-');
      const baseTitle = payload.title ?? '';
      const title = isConflictCopy && !baseTitle.endsWith(' (conflict)') ? `${baseTitle} (conflict)`.trimStart() : baseTitle;
      return {
        id: row.recordId,
        title,
        username: payload.username ?? '',
        password: payload.password ?? '',
        url: payload.url ?? '',
        notes: payload.notes,
        totpSecret: payload.totpSecret,
        folder: payload.folder,
        createdAt: typeof payload.createdAt === 'number' ? payload.createdAt : row.updatedAt,
        updatedAt: typeof payload.updatedAt === 'number' ? payload.updatedAt : row.updatedAt,
        version: row.version,
      };
    } catch {
      return null;
    }
  }

  private passwordRows(includeDeleted = false): VaultRecord[] {
    const sql = includeDeleted
      ? "SELECT id, collection, record_id AS recordId, ciphertext, version, deleted, updated_at AS updatedAt, clock FROM vault_records WHERE collection = 'passwords'"
      : "SELECT id, collection, record_id AS recordId, ciphertext, version, deleted, updated_at AS updatedAt, clock FROM vault_records WHERE collection = 'passwords' AND deleted = 0";
    return this.ctx.db.all<{
      id: string;
      collection: string;
      recordId: string;
      ciphertext: string;
      version: number;
      deleted: number | boolean;
      updatedAt: number;
      clock: string;
    }>(sql).map((r) => ({
      id: r.id,
      collection: r.collection,
      recordId: r.recordId,
      ciphertext: r.ciphertext,
      version: Number(r.version),
      deleted: !!r.deleted,
      updatedAt: Number(r.updatedAt),
      clock: r.clock,
    }));
  }

  private writeRow(input: {
    recordId: string;
    ciphertext: string;
    version: number;
    deleted: boolean;
    updatedAt: number;
    clock: Record<string, number>;
  }): void {
    this.ctx.db.run(
      `INSERT INTO vault_records(id, collection, record_id, ciphertext, version, deleted, updated_at, clock)
       VALUES(?, 'passwords', ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         ciphertext = excluded.ciphertext,
         version = excluded.version,
         deleted = excluded.deleted,
         updated_at = excluded.updated_at,
         clock = excluded.clock`,
      `passwords:${input.recordId}`,
      input.recordId,
      input.ciphertext,
      input.version,
      input.deleted ? 1 : 0,
      input.updatedAt,
      VaultServiceImpl.canonicalClock(input.clock),
    );
  }

  private summarize(entry: VaultEntry): VaultEntrySummary {
    return {
      id: entry.id,
      title: entry.title,
      username: entry.username,
      url: entry.url,
      folder: entry.folder,
      updatedAt: entry.updatedAt,
      version: entry.version,
      hasPassword: !!entry.password,
    };
  }

  entries(): VaultEntrySummary[] {
    if (!this.unlocked || !this.vek) return [];
    const out: VaultEntrySummary[] = [];
    for (const row of this.passwordRows()) {
      const entry = this.decryptEntry(row);
      if (entry) out.push(this.summarize(entry));
    }
    return out.sort((a, b) => a.title.toLowerCase().localeCompare(b.title.toLowerCase()) || a.id.localeCompare(b.id));
  }

  async getEntry(id: string): Promise<VaultEntry | null> {
    const vek = this.requireVek();
    void vek;
    const row = this.passwordRows(true).find((r) => r.recordId === id);
    if (!row || row.deleted) return null;
    return this.decryptEntry(row);
  }

  async addEntry(input: {
    title: string;
    username: string;
    password: string;
    url?: string;
    notes?: string;
    folder?: string;
  }): Promise<VaultEntry> {
    const vek = this.requireVek();
    const now = Date.now();
    const recordId = randomUUID();
    const version = 1;
    const clock = this.clockFrom(null);
    const payload: StoredEntryPayload = {
      title: input.title ?? '',
      username: input.username ?? '',
      password: input.password ?? '',
      url: input.url ?? '',
      notes: input.notes,
      folder: input.folder,
      createdAt: now,
      updatedAt: now,
    };
    const ciphertext = sealJson(vek, payload, this.entryAad(recordId, version));
    this.writeRow({ recordId, ciphertext, version, deleted: false, updatedAt: now, clock });
    this.touchActivity();
    this.ctx.bus.emit('vault:changed', {});
    return {
      id: recordId,
      title: payload.title,
      username: payload.username,
      password: payload.password,
      url: payload.url,
      notes: payload.notes,
      folder: payload.folder,
      createdAt: now,
      updatedAt: now,
      version,
    };
  }

  async updateEntry(
    id: string,
    patch: Partial<Pick<VaultEntry, 'title' | 'username' | 'password' | 'url' | 'notes' | 'folder'>>,
  ): Promise<VaultEntry> {
    const vek = this.requireVek();
    const row = this.passwordRows(true).find((r) => r.recordId === id);
    if (!row || row.deleted) throw new Error('Entry not found');
    const existing = this.decryptEntry(row);
    if (!existing) throw new Error('Entry not found');
    const now = Date.now();
    const version = row.version + 1;
    const clock = this.clockFrom(row.clock);
    const payload: StoredEntryPayload = {
      title: patch.title ?? existing.title,
      username: patch.username ?? existing.username,
      password: patch.password ?? existing.password,
      url: patch.url ?? existing.url,
      notes: patch.notes ?? existing.notes,
      totpSecret: existing.totpSecret,
      folder: patch.folder ?? existing.folder,
      createdAt: existing.createdAt,
      updatedAt: now,
    };
    const ciphertext = sealJson(vek, payload, this.entryAad(id, version));
    this.writeRow({ recordId: id, ciphertext, version, deleted: false, updatedAt: now, clock });
    this.touchActivity();
    this.ctx.bus.emit('vault:changed', {});
    return {
      id,
      title: payload.title,
      username: payload.username,
      password: payload.password,
      url: payload.url,
      notes: payload.notes,
      totpSecret: payload.totpSecret,
      folder: payload.folder,
      createdAt: payload.createdAt,
      updatedAt: now,
      version,
    };
  }

  async deleteEntry(id: string): Promise<void> {
    this.requireVek();
    const row = this.passwordRows(true).find((r) => r.recordId === id);
    if (!row || row.deleted) return;
    const now = Date.now();
    const clock = this.clockFrom(row.clock);
    // Keep the ciphertext for tombstone integrity but bump version/clock so the
    // deletion dominates prior edits.
    this.writeRow({
      recordId: id,
      ciphertext: row.ciphertext,
      version: row.version + 1,
      deleted: true,
      updatedAt: now,
      clock,
    });
    this.touchActivity();
    this.ctx.bus.emit('vault:changed', {});
  }

  generate(opts: PasswordGeneratorOptions): string {
    return generatePassword({
      length: opts.length,
      uppercase: opts.uppercase,
      lowercase: opts.lowercase,
      numbers: opts.numbers,
      symbols: opts.symbols,
      passphrase: opts.passphrase,
      words: opts.words,
      separator: opts.separator,
    });
  }

  findForUrl(url: string): VaultEntrySummary[] {
    if (!this.unlocked || !this.vek) return [];
    const targetDomain = domainOf(url);
    if (!targetDomain) return [];
    const matches: VaultEntrySummary[] = [];
    for (const row of this.passwordRows()) {
      const entry = this.decryptEntry(row);
      if (!entry) continue;
      if (entry.url && domainOf(entry.url) === targetDomain) matches.push(this.summarize(entry));
    }
    return matches.sort((a, b) => a.title.toLowerCase().localeCompare(b.title.toLowerCase()) || a.id.localeCompare(b.id));
  }

  // ---- clipboard ---------------------------------------------------------

  private async copyToClipboard(id: string, field: 'password' | 'username'): Promise<void> {
    this.requireVek();
    const entry = await this.getEntry(id);
    if (!entry) throw new Error('Entry not found');
    const text = field === 'password' ? entry.password : entry.username;
    let clipboard: { writeText?: (s: string) => void; readText?: () => string };
    try {
      const electron = (await import('electron')) as unknown as { clipboard?: typeof clipboard };
      if (!electron?.clipboard?.writeText) throw new Error('no clipboard');
      clipboard = electron.clipboard;
    } catch {
      throw new Error('clipboard unavailable');
    }
    clipboard.writeText!(text);
    this.clipboardHandle = clipboard;
    this.touchActivity();
    // Auto-clear the clipboard after 30s if it still holds our secret.
    const existing = this.clipboardClearTimers.get(field);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      this.clipboardClearTimers.delete(field);
      try {
        if (clipboard.readText?.() === text) clipboard.writeText!('');
      } catch {
        /* ignore */
      }
    }, 30_000);
    if (typeof timer.unref === 'function') timer.unref();
    this.clipboardClearTimers.set(field, timer);
  }

  async copyPassword(id: string): Promise<void> {
    await this.copyToClipboard(id, 'password');
  }

  async copyUsername(id: string): Promise<void> {
    await this.copyToClipboard(id, 'username');
  }

  // ---- CSV / backup ------------------------------------------------------

  async importCsv(csv: string): Promise<ImportSummary> {
    this.requireVek();
    const summary: ImportSummary = { passwords: 0, bookmarks: 0, history: 0, settings: 0, skipped: 0, errors: [] };
    if (!csv || !csv.trim()) return summary;
    const rows = parseCsv(csv);
    if (rows.length === 0) return summary;
    // Locate the header row (first non-empty row that maps known columns).
    let headerIdx = -1;
    let mapping: CsvMapping | null = null;
    for (let i = 0; i < Math.min(rows.length, 5); i++) {
      const candidate = mapHeaders(rows[i]);
      if (candidate && candidate.password >= 0) {
        headerIdx = i;
        mapping = candidate;
        break;
      }
    }
    if (!mapping || headerIdx < 0) {
      summary.errors.push('Could not detect CSV headers (expected password manager export format)');
      summary.skipped = Math.max(0, rows.length - 1);
      return summary;
    }
    const map = mapping;
    const cell = (row: string[], idx: number): string => (idx >= 0 && idx < row.length ? (row[idx] ?? '').trim() : '');
    for (let i = headerIdx + 1; i < rows.length; i++) {
      const row = rows[i];
      if (row.every((c) => !c.trim())) continue;
      const password = cell(row, map.password);
      const username = cell(row, map.username);
      const url = cell(row, map.url);
      const title = cell(row, map.title);
      if (!password && !username && !url) {
        // Bitwarden CSV exports include non-login rows (notes/cards/identities).
        summary.skipped++;
        continue;
      }
      if (!password && !username) {
        summary.skipped++;
        continue;
      }
      try {
        const notes = cell(row, map.notes) || undefined;
        const folder = cell(row, map.folder) || undefined;
        const entryTitle = title || (url ? domainOf(url) || url : username || 'Untitled');
        const created = await this.addEntry({
          title: entryTitle,
          username,
          password,
          url,
          notes,
          folder,
        });
        const totp = cell(row, map.totp);
        if (totp) {
          // Store extra fields without bumping the version (same payload, updated notes).
          const payload: StoredEntryPayload = {
            title: entryTitle,
            username,
            password,
            url,
            notes,
            folder,
            totpSecret: totp,
            createdAt: created.createdAt,
            updatedAt: created.updatedAt,
          };
          const vek = this.vek;
          if (vek) {
            const clockRow = this.passwordRows(true).find((r) => r.recordId === created.id);
            if (clockRow) {
              this.writeRow({
                recordId: created.id,
                ciphertext: sealJson(vek, payload, this.entryAad(created.id, created.version)),
                version: created.version,
                deleted: false,
                updatedAt: created.updatedAt,
                clock: JSON.parse(clockRow.clock || '{}') as Record<string, number>,
              });
            }
          }
        }
        summary.passwords++;
      } catch (err) {
        summary.skipped++;
        summary.errors.push(`Row ${i + 1}: ${(err as Error).message}`);
      }
    }
    return summary;
  }

  async exportCsv(): Promise<string | null> {
    if (!this.unlocked || !this.vek) return null;
    const lines: string[] = ['name,url,username,password,note,folder'];
    const entries = this.entries();
    for (const summary of entries) {
      const entry = await this.getEntry(summary.id);
      if (!entry) continue;
      lines.push(
        [entry.title, entry.url, entry.username, entry.password, entry.notes ?? '', entry.folder ?? '']
          .map((v) => csvEscape(v))
          .join(','),
      );
    }
    this.touchActivity();
    return lines.join('\r\n') + '\r\n';
  }

  async exportBackup(): Promise<string | null> {
    if (!this.unlocked || !this.vek) return null;
    const meta = this.meta ?? this.loadMeta();
    if (!meta) return null;
    const rows = this.passwordRows(true).map((r) => ({
      id: r.id,
      collection: r.collection,
      recordId: r.recordId,
      ciphertext: Buffer.from(r.ciphertext, 'utf8').toString('base64'),
      version: r.version,
      deleted: r.deleted,
      updatedAt: r.updatedAt,
      clock: r.clock,
    }));
    const backup = {
      format: 'feverdream-vault-backup',
      version: 1,
      exportedAt: Date.now(),
      meta,
      rows,
    };
    this.touchActivity();
    return JSON.stringify(backup, null, 2);
  }

  // ---- sync integration --------------------------------------------------

  getVek(): Buffer | null {
    return this.unlocked && this.vek ? this.vek : null;
  }

  /** Seal an arbitrary value for a synced collection using the vault VEK. */
  sealForSync(collection: string, recordId: string, value: unknown, version: number): string | null {
    if (!this.unlocked || !this.vek) return null;
    return sealJson(this.vek, value, recordAad(collection, recordId, 'entry', version));
  }

  /** Decrypt a value sealed by sealForSync. Returns null when locked or invalid. */
  openForSync<T>(collection: string, recordId: string, ciphertext: string, version: number): T | null {
    if (!this.unlocked || !this.vek || !ciphertext) return null;
    try {
      return openJson<T>(this.vek, ciphertext, recordAad(collection, recordId, 'entry', version));
    } catch {
      return null;
    }
  }

  /** Seal a plain string (used for snapshot-style records such as open tabs). */
  sealStringForSync(collection: string, recordId: string, value: string, version: number): string | null {
    if (!this.unlocked || !this.vek) return null;
    const aad = recordAad(collection, recordId, 'entry', version);
    const core = rustCore();
    if (core) {
      try {
        return core.sealString(
          this.vek.toString('hex'),
          value,
          aad,
          randomBytes(12).toString('hex'),
        );
      } catch (err) {
        console.warn('[vault] rust seal failed, falling back to TS:', (err as Error).message);
      }
    }
    return sealString(this.vek, value, aad);
  }

  /** Decrypt a string sealed by sealStringForSync. */
  openStringForSync(collection: string, recordId: string, ciphertext: string, version: number): string | null {
    if (!this.unlocked || !this.vek || !ciphertext) return null;
    const aad = recordAad(collection, recordId, 'entry', version);
    const core = rustCore();
    if (core) {
      try {
        return core.openString(this.vek.toString('hex'), ciphertext, aad);
      } catch (err) {
        console.warn('[vault] rust open failed, falling back to TS:', (err as Error).message);
      }
    }
    try {
      return openString(this.vek, ciphertext, aad);
    } catch {
      return null;
    }
  }

  getPasswordSyncRows(): VaultRecord[] {
    return this.passwordRows(true);
  }

  /**
   * Write merged password rows (as produced by sync-core) back into SQLite.
   * Rows are upserted by primary key; unchanged rows are rewritten harmlessly.
   */
  applyPasswordSync(rows: VaultRecord[], _localDeviceId?: string): void {
    let changed = false;
    for (const row of rows) {
      if (row.collection !== 'passwords') continue;
      const existing = this.ctx.db.get<{ ciphertext: string; version: number; deleted: number; updated_at: number; clock: string }>(
        'SELECT ciphertext, version, deleted, updated_at, clock FROM vault_records WHERE id = ?',
        `passwords:${row.recordId}`,
      );
      const parsedRowClock = JSON.parse(row.clock || '{}') as Record<string, number>;
      if (
        existing &&
        existing.ciphertext === row.ciphertext &&
        Number(existing.version) === row.version &&
        !!existing.deleted === row.deleted &&
        Number(existing.updated_at) === row.updatedAt &&
        VaultServiceImpl.canonicalClock(existing.clock ? (JSON.parse(existing.clock) as Record<string, number>) : {}) ===
          VaultServiceImpl.canonicalClock(parsedRowClock)
      ) {
        continue;
      }
      this.writeRow({
        recordId: row.recordId,
        ciphertext: row.ciphertext,
        version: row.version,
        deleted: row.deleted,
        updatedAt: row.updatedAt,
        clock: JSON.parse(row.clock || '{}') as Record<string, number>,
      });
      changed = true;
    }
    if (changed) this.ctx.bus.emit('vault:changed', {});
  }

  notifySyncApplied(): void {
    this.ctx.bus.emit('vault:changed', {});
  }
}

/** Public path helper shared with the sync service. */
export function defaultVaultMetaPath(settingsPath: string): string {
  return path.join(path.dirname(settingsPath), 'vault.meta.json');
}
