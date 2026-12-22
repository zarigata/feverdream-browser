// End-to-end encrypted sync to Google Drive's hidden appDataFolder.
// The vault VEK encrypts every payload; Drive only ever sees ciphertext plus a
// small plaintext KDF metadata file. No top-level Electron import.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { sha256Hex } from '@feverdream/crypto';
import {
  decodeBundle,
  encodeBundle,
  filterByCollection,
  mergeBundleIntoLocal,
  pendingChangesFromRows,
  pruneTombstones,
  serializeClock,
  setClockCounter,
  sortRecords,
  syncRecordId,
  tombstonesFromRecords,
  type CollectionName,
  type RemoteBundle,
  type SyncRecord,
} from '@feverdream/sync-core';
import type { AppContext, SyncServiceContract } from './contracts';
import type { VaultRecord } from './db';
import type { GoogleAccountInfo, Settings, SyncStatus } from '../shared/types';
import { DEFAULT_SETTINGS } from '../shared/defaults';
import { getSafeStorage, isKeychainAvailable, type VaultMeta } from './vault';
import { rustCore } from './rust-core';
import {
  fetchUserInfo,
  refreshAccessToken,
  revokeToken,
  runLoopbackFlow,
  getClientId,
  type FetchFn,
} from './oauth';
import {
  DEVICE_BUNDLE_PREFIX,
  DriveClient,
  DriveAuthError,
  META_FILE_NAME,
  REMOTE_FILE_PREFIX,
  deviceBundleName,
  isDeviceBundleFile,
} from './drive';
import { log } from './logger';
import { syncedSettingValue } from './settings';
import { bookmarkKey, isSafeBookmarkUrl } from './bookmarks';

export interface SyncOptions {
  /** Override the local vault meta file path (defaults to a sibling of settings.json). */
  vaultMetaPath?: string;
  fetchFn?: FetchFn;
  openExternal?: (url: string) => Promise<void>;
  clientId?: string;
  deviceName?: string;
  onCollectionApplied?: (collection: string) => void;
  /** Disable interval/debounced auto-sync (tests drive syncNow manually). */
  autoSync?: boolean;
}

interface VaultExtras {
  getPasswordSyncRows?: () => VaultRecord[];
  applyPasswordSync?: (rows: VaultRecord[], localDeviceId?: string) => void;
  sealForSync?: (collection: string, recordId: string, value: unknown, version: number) => string | null;
  openForSync?: <T>(collection: string, recordId: string, ciphertext: string, version: number) => T | null;
  adoptMeta?: (meta: VaultMeta) => Promise<void>;
}

interface CachedRecord {
  record: SyncRecord;
  /** Hash of the plaintext applied locally (settings/mods/openTabs change detection). */
  plainHash?: string;
}

interface BookmarkPayload {
  url: string;
  title: string;
  favicon: string | null;
  folder: string | null;
  order: number;
  createdAt: number;
  updatedAt: number;
}

interface HistoryPayload {
  url: string;
  title: string;
  favicon: string | null;
  visitedAt: number;
  visitCount: number;
  transition?: string | null;
}

interface BookmarkRow {
  id: string;
  url: string;
  title: string;
  favicon: string | null;
  folder: string | null;
  sort_order: number;
  created_at: number;
  updated_at: number;
}

interface HistoryRow {
  id: string;
  url: string;
  title: string;
  favicon: string | null;
  visited_at: number;
  visit_count: number;
  transition: string | null;
}

const SETTINGS_SYNC_KEYS: (keyof Settings)[] = [
  'themeId',
  'accentColor',
  'customCss',
  'density',
  'tabLayout',
  'showBookmarksBar',
  'sidebarVisible',
  'activeModId',
  'soundsEnabled',
  'soundVolume',
  'keyboardSounds',
  'backgroundMusic',
  'backgroundMusicVolume',
  'searchEngineId',
  'customSearchUrl',
  'homepage',
  'startupMode',
  'newTabUrl',
  'defaultShieldLevel',
  'httpsFirst',
  'dohEnabled',
  'dohProvider',
  'blockThirdPartyCookies',
  'referrerTrimming',
  'fingerprintNoise',
  'askBeforePermissions',
  'sendDnt',
  'autoSleepMinutes',
  'lowMemoryMode',
  'backgroundThrottling',
  'askDownloadLocation',
  'openDownloadsAutomatically',
  'syncHistory',
  'syncOpenTabs',
  'syncMods',
  'syncIntervalMinutes',
  'spellcheck',
  'forceDark',
  'language',
];

const HISTORY_SYNC_LIMIT = 1000;
const DEBOUNCE_MS = 2000;

export class SyncServiceImpl implements SyncServiceContract {
  private readonly options: SyncOptions;
  private readonly vaultMetaPath: string;
  private readonly fetchFn: FetchFn;
  private readonly cache = new Map<string, CachedRecord>();
  private readonly deviceName: string;
  private syncing = false;
  private applyingRemote = false;
  private intervalTimer: ReturnType<typeof setInterval> | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private keychain = false;
  private deviceIdCache: string | null = null;
  private initialized = false;

  constructor(
    private readonly ctx: AppContext,
    opts: SyncOptions = {},
  ) {
    this.options = opts;
    this.vaultMetaPath = opts.vaultMetaPath ?? path.join(path.dirname(ctx.settingsPath), 'vault.meta.json');
    this.fetchFn = opts.fetchFn ?? fetch;
    this.deviceName = (opts.deviceName ?? os.hostname() ?? 'FeverDream Device').slice(0, 64);
  }

  /** Public path helper for callers that need the meta file location. */
  get vaultMetaFilePath(): string {
    return this.vaultMetaPath;
  }

  // ---- meta helpers ------------------------------------------------------

  private getMeta(key: string): string | null {
    try {
      const row = this.ctx.db.get<{ value: string }>('SELECT value FROM sync_meta WHERE key = ?', key);
      return row ? row.value : null;
    } catch {
      return null;
    }
  }

  private setMeta(key: string, value: string): void {
    this.ctx.db.run('INSERT INTO sync_meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value);
  }

  private clearMeta(key: string): void {
    try {
      this.ctx.db.run('DELETE FROM sync_meta WHERE key = ?', key);
    } catch {
      /* ignore */
    }
  }

  private deviceId(): string {
    if (this.deviceIdCache) return this.deviceIdCache;
    const existing = this.getMeta('sync.deviceId');
    if (existing) {
      this.deviceIdCache = existing;
      return existing;
    }
    const id = randomUUID();
    this.setMeta('sync.deviceId', id);
    this.deviceIdCache = id;
    return id;
  }

  private nextLocalCounter(): number {
    const base = Number(this.getMeta('sync.localCounter') ?? '0') || 0;
    const next = base + 1;
    this.setMeta('sync.localCounter', String(next));
    return next;
  }

  private clientId(): string {
    const fromOptions = (this.options.clientId ?? '').trim();
    if (fromOptions) return fromOptions;
    const stored = (this.getMeta('sync.clientId') ?? '').trim();
    if (stored) return stored;
    return getClientId();
  }

  private pendingCount(): number {
    return Number(this.getMeta('sync.pending') ?? '0') || 0;
  }

  private bumpPending(): void {
    this.setMeta('sync.pending', String(this.pendingCount() + 1));
  }

  // ---- token persistence -------------------------------------------------

  private async encodeRefreshToken(token: string): Promise<string> {
    if (this.keychain || (!this.options.fetchFn && process.platform !== 'linux')) {
      try {
        const ss = await getSafeStorage();
        if (ss?.encryptStringAsync) {
          const encrypted = await ss.encryptStringAsync(token);
          return `enc:${Buffer.from(encrypted).toString('base64')}`;
        }
      } catch (err) {
        log.warn('[sync] keychain encrypt failed, falling back to plain storage:', (err as Error).message);
      }
    }
    return `plain:${token}`;
  }

  private async decodeRefreshToken(stored: string | null): Promise<string | null> {
    if (!stored) return null;
    if (stored.startsWith('plain:')) return stored.slice(6);
    if (stored.startsWith('enc:')) {
      try {
        const ss = await getSafeStorage();
        if (!ss?.decryptStringAsync) return null;
        return await ss.decryptStringAsync(Buffer.from(stored.slice(4), 'base64'));
      } catch {
        return null;
      }
    }
    return stored;
  }

  private async getRefreshToken(): Promise<string | null> {
    return this.decodeRefreshToken(this.getMeta('sync.refreshTokenEnc'));
  }

  private async setRefreshToken(token: string): Promise<void> {
    this.setMeta('sync.refreshTokenEnc', await this.encodeRefreshToken(token));
  }

  private setAccount(account: GoogleAccountInfo): void {
    this.setMeta('sync.account', JSON.stringify({ email: account.email, name: account.name, picture: account.picture }));
  }

  private getAccount(): GoogleAccountInfo | null {
    const raw = this.getMeta('sync.account');
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as Partial<GoogleAccountInfo>;
      if (!parsed || typeof parsed !== 'object') return null;
      return { email: parsed.email ?? null, name: parsed.name ?? null, picture: parsed.picture ?? null };
    } catch {
      return null;
    }
  }

  // ---- lifecycle / status ------------------------------------------------

  async init(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;
    this.deviceId();
    this.keychain = await isKeychainAvailable();
    await this.armInterval();
  }

  status(): SyncStatus {
    const connected = this.isConnectedSync();
    const lastSyncRaw = this.getMeta('sync.lastSyncAt');
    const lastError = this.getMeta('sync.lastError');
    return {
      configured: !!this.clientId(),
      connected,
      accountEmail: this.getAccount()?.email ?? null,
      lastSyncAt: lastSyncRaw ? Number(lastSyncRaw) || null : null,
      lastError: lastError ? lastError : null,
      syncing: this.syncing,
      pendingChanges: this.pendingCount(),
      deviceId: this.deviceId(),
    };
  }

  async account(): Promise<GoogleAccountInfo> {
    return this.getAccount() ?? { email: null, name: null, picture: null };
  }

  private isConnectedSync(): boolean {
    if (!this.getMeta('sync.refreshTokenEnc')) return false;
    return !!this.getMeta('sync.account');
  }

  isConnected(): boolean {
    return this.isConnectedSync();
  }

  private async armInterval(): Promise<void> {
    this.stopInterval();
    if (this.options.autoSync === false) return;
    if (!this.isConnectedSync()) return;
    const minutes = this.ctx.settings.get().syncIntervalMinutes;
    if (!minutes || minutes <= 0) return;
    this.intervalTimer = setInterval(() => {
      void this.syncNow();
    }, Math.max(1, minutes) * 60_000);
    if (typeof this.intervalTimer.unref === 'function') this.intervalTimer.unref();
  }

  private stopInterval(): void {
    if (this.intervalTimer) {
      clearInterval(this.intervalTimer);
      this.intervalTimer = null;
    }
  }

  private clearDebounce(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
  }

  async shutdown(): Promise<void> {
    this.stopInterval();
    this.clearDebounce();
    this.syncing = false;
  }

  // ---- connect / disconnect / configure ---------------------------------

  private async defaultOpenExternal(url: string): Promise<void> {
    try {
      const electron = (await import('electron')) as unknown as { shell?: { openExternal: (u: string) => Promise<void> } };
      if (!electron?.shell?.openExternal) throw new Error('shell unavailable');
      await electron.shell.openExternal(url);
    } catch {
      throw new Error('Cannot open the system browser for Google sign-in');
    }
  }

  async connect(_windowId?: string): Promise<SyncStatus> {
    const clientId = this.clientId();
    if (!clientId) {
      throw new Error('Google OAuth client ID is not configured (set FEVERDREAM_GOOGLE_CLIENT_ID or call configure({ clientId }))');
    }
    await this.init();
    const openExternal = this.options.openExternal ?? ((url: string) => this.defaultOpenExternal(url));
    const tokens = await runLoopbackFlow({ clientId, fetchFn: this.fetchFn, openExternal });
    if (!tokens.refreshToken) throw new Error('Google did not return a refresh token (try removing the app from your Google account and reconnecting)');
    await this.setRefreshToken(tokens.refreshToken);
    const user = await fetchUserInfo(tokens.accessToken, this.fetchFn);
    this.setAccount({ email: user.email, name: user.name, picture: user.picture });
    this.setMeta('sync.lastError', '');
    this.ctx.settings.set({ syncEnabled: true });
    await this.armInterval();
    this.ctx.bus.emit('sync:changed', {});
    return this.syncNow();
  }

  async disconnect(opts?: { deleteRemote?: boolean }): Promise<SyncStatus> {
    await this.init();
    const refreshToken = await this.getRefreshToken();
    const clientId = this.clientId();
    if (refreshToken) {
      if (opts?.deleteRemote) {
        try {
          const tokens = await refreshAccessToken({ refreshToken, clientId, fetchFn: this.fetchFn });
          const drive = new DriveClient({ accessToken: tokens.accessToken, fetchFn: this.fetchFn });
          const files = await drive.listAppDataFiles();
          for (const file of files) {
            if (typeof file.name === 'string' && file.name.startsWith(REMOTE_FILE_PREFIX)) {
              await drive.deleteFile(file.id);
            }
          }
        } catch (err) {
          log.warn('[sync] failed to delete remote sync data:', (err as Error).message);
        }
      }
      try {
        await revokeToken(refreshToken, this.fetchFn);
      } catch (err) {
        log.warn('[sync] token revocation failed (best effort):', (err as Error).message);
      }
    }
    this.clearMeta('sync.refreshTokenEnc');
    this.clearMeta('sync.account');
    this.setMeta('sync.lastError', '');
    this.stopInterval();
    this.clearDebounce();
    this.syncing = false;
    this.ctx.bus.emit('sync:changed', {});
    return this.status();
  }

  async configure(opts: {
    clientId?: string;
    history?: boolean;
    openTabs?: boolean;
    mods?: boolean;
    intervalMinutes?: number;
  }): Promise<SyncStatus> {
    await this.init();
    if (opts.clientId !== undefined) this.setMeta('sync.clientId', opts.clientId.trim());
    const patch: Partial<Settings> = {};
    if (opts.history !== undefined) patch.syncHistory = opts.history;
    if (opts.openTabs !== undefined) patch.syncOpenTabs = opts.openTabs;
    if (opts.mods !== undefined) patch.syncMods = opts.mods;
    if (opts.intervalMinutes !== undefined) {
      patch.syncIntervalMinutes = Number.isFinite(opts.intervalMinutes) ? Math.max(0, Math.floor(opts.intervalMinutes)) : 0;
    }
    if (Object.keys(patch).length > 0) this.ctx.settings.set(patch);
    await this.armInterval();
    this.ctx.bus.emit('sync:changed', {});
    return this.status();
  }

  onLocalChange(_collection: 'bookmarks' | 'passwords' | 'settings' | 'history' | 'mods'): void {
    if (this.applyingRemote) return;
    this.bumpPending();
    this.ctx.bus.emit('sync:changed', {});
    if (this.options.autoSync === false) return;
    if (!this.isConnectedSync() || !this.ctx.settings.get().syncEnabled) return;
    this.clearDebounce();
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      void this.syncNow();
    }, DEBOUNCE_MS);
    if (typeof this.debounceTimer.unref === 'function') this.debounceTimer.unref();
  }

  // ---- remote vault meta -------------------------------------------------

  private readLocalVaultMeta(): VaultMeta | null {
    try {
      if (!fs.existsSync(this.vaultMetaPath)) return null;
      const parsed = JSON.parse(fs.readFileSync(this.vaultMetaPath, 'utf8')) as VaultMeta;
      if (!parsed || typeof parsed !== 'object' || typeof parsed.vaultId !== 'string' || !parsed.wrappedVek) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  private writeLocalVaultMeta(meta: VaultMeta): void {
    const dir = path.dirname(this.vaultMetaPath);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${this.vaultMetaPath}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmp, JSON.stringify(meta, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, this.vaultMetaPath);
  }

  /**
   * Ensure the remote `feverdream.vault.meta.json` matches the local vault.
   * Returns false when the remote vault belongs to a different vaultId.
   */
  private async reconcileVaultMeta(drive: DriveClient): Promise<{ ok: boolean; error?: string }> {
    const files = await drive.listAppDataFiles(`name = '${META_FILE_NAME}' and trashed = false`);
    const remoteFile = files.find((f) => f.name === META_FILE_NAME) ?? null;
    const localMeta = this.readLocalVaultMeta();

    if (!remoteFile && localMeta) {
      await drive.createOnly({ name: META_FILE_NAME, content: JSON.stringify(localMeta) });
      this.setMeta('sync.vaultIdSent', localMeta.vaultId);
      return { ok: true };
    }
    if (remoteFile && localMeta) {
      const content = await drive.getFileContent(remoteFile.id);
      if (!content) return { ok: true };
      let remoteMeta: VaultMeta;
      try {
        remoteMeta = JSON.parse(content) as VaultMeta;
      } catch {
        return { ok: false, error: 'Remote vault metadata is corrupted' };
      }
      if (remoteMeta.vaultId !== localMeta.vaultId) {
        return { ok: false, error: 'Remote vault belongs to a different vault' };
      }
      // If the remote meta is newer (e.g. password changed on another device), adopt it
      // only when we cannot compare; the wrapped VEK differs only on password change.
      const remoteUpdated = Number(remoteMeta.updatedAt) || 0;
      const localUpdated = Number(localMeta.updatedAt) || 0;
      // Both metas come from separate JSON.parse calls, so wrappedVek
      // objects are never identical by reference — compare serialized
      // content, otherwise the warning fires on every newer remote.
      if (remoteUpdated > localUpdated && JSON.stringify(remoteMeta.wrappedVek) !== JSON.stringify(localMeta.wrappedVek)) {
        // Do not silently swap keys under an unlocked vault; leave local meta in place.
        log.warn('[sync] remote vault metadata is newer; keeping local keys until next unlock/password sync');
      }
      this.setMeta('sync.vaultIdSent', localMeta.vaultId);
      return { ok: true };
    }
    if (!localMeta && remoteFile) {
      const content = await drive.getFileContent(remoteFile.id);
      if (!content) return { ok: true };
      let remoteMeta: VaultMeta;
      try {
        remoteMeta = JSON.parse(content) as VaultMeta;
      } catch {
        return { ok: false, error: 'Remote vault metadata is corrupted' };
      }
      if (!remoteMeta || typeof remoteMeta.vaultId !== 'string' || !remoteMeta.wrappedVek) {
        return { ok: false, error: 'Remote vault metadata is invalid' };
      }
      this.writeLocalVaultMeta(remoteMeta);
      const vault = this.ctx.vault as unknown as VaultExtras;
      if (typeof vault.adoptMeta === 'function') {
        try {
          await vault.adoptMeta(remoteMeta);
        } catch (err) {
          log.warn('[sync] failed to adopt remote vault meta:', (err as Error).message);
        }
      }
      this.ctx.bus.emit('vault:changed', {});
      return { ok: true };
    }
    return { ok: true };
  }

  // ---- building local records -------------------------------------------

  private settingsSnapshot(): Record<string, unknown> {
    const settings = this.ctx.settings.get();
    const snapshot: Record<string, unknown> = {};
    for (const key of SETTINGS_SYNC_KEYS) snapshot[key] = settings[key];
    return snapshot;
  }

  private snapshotHash(snapshot: unknown): string {
    return sha256Hex(JSON.stringify(snapshot));
  }

  private isDefaultSettingsSnapshot(snapshot: Record<string, unknown>): boolean {
    for (const key of SETTINGS_SYNC_KEYS) {
      const a = JSON.stringify(snapshot[key]);
      const b = JSON.stringify(DEFAULT_SETTINGS[key]);
      if (a !== b) return false;
    }
    return true;
  }

  private buildLocalBookmarkRecords(vault: VaultExtras, deviceId: string): { records: SyncRecord[]; built: Map<string, SyncRecord> } {
    const records: SyncRecord[] = [];
    const built = new Map<string, SyncRecord>();
    let rows: BookmarkRow[] = [];
    try {
      rows = this.ctx.db.all<BookmarkRow>(
        'SELECT id, url, title, favicon, folder, sort_order, created_at, updated_at FROM bookmarks',
      );
    } catch {
      rows = [];
    }
    const seen = new Set<string>();
    for (const row of rows) {
      const recordId = row.id;
      const key = syncRecordId('bookmarks', recordId);
      seen.add(recordId);
      const cached = this.cache.get(key)?.record;
      if (cached && !cached.deleted && cached.updatedAt === Number(row.updated_at)) {
        records.push(cached);
        built.set(key, cached);
        continue;
      }
      const version = cached ? cached.version + 1 : 1;
      const clock = cached
        ? setClockCounter(cached.clock, deviceId, this.nextLocalCounter())
        : { [deviceId]: this.nextLocalCounter() };
      const payload: BookmarkPayload = {
        url: row.url,
        title: row.title,
        favicon: row.favicon ?? null,
        folder: row.folder ?? null,
        order: Number(row.sort_order) || 0,
        createdAt: Number(row.created_at) || Date.now(),
        updatedAt: Number(row.updated_at) || Date.now(),
      };
      const ciphertext = vault.sealForSync?.('bookmarks', recordId, payload, version) ?? '';
      if (!ciphertext) continue;
      const record: SyncRecord = {
        id: key,
        collection: 'bookmarks',
        recordId,
        version,
        updatedAt: payload.updatedAt,
        deleted: false,
        clock,
        ciphertext,
      };
      records.push(record);
      built.set(key, record);
    }
    // Local bookmarks that disappeared since the last sync become tombstones.
    for (const [key, entry] of this.cache) {
      const record = entry.record;
      if (record.collection !== 'bookmarks' || record.deleted) continue;
      if (seen.has(record.recordId)) continue;
      const tombstone: SyncRecord = {
        id: key,
        collection: 'bookmarks',
        recordId: record.recordId,
        version: record.version + 1,
        updatedAt: Date.now(),
        deleted: true,
        clock: setClockCounter(record.clock, deviceId, this.nextLocalCounter()),
        ciphertext: record.ciphertext,
      };
      records.push(tombstone);
      built.set(key, tombstone);
    }
    return { records, built };
  }

  private buildSingleRecord(
    vault: VaultExtras,
    deviceId: string,
    collection: CollectionName,
    recordId: string,
    snapshot: unknown,
  ): SyncRecord | null {
    const key = syncRecordId(collection, recordId);
    const hash = this.snapshotHash(snapshot);
    const cached = this.cache.get(key);
    if (cached && cached.plainHash === hash && !cached.record.deleted) return cached.record;
    const version = cached ? cached.record.version + 1 : 1;
    const clock = cached
      ? setClockCounter(cached.record.clock, deviceId, this.nextLocalCounter())
      : { [deviceId]: this.nextLocalCounter() };
    const ciphertext = vault.sealForSync?.(collection, recordId, snapshot, version) ?? '';
    if (!ciphertext) return null;
    return {
      id: key,
      collection,
      recordId,
      version,
      updatedAt: Date.now(),
      deleted: false,
      clock,
      ciphertext,
    };
  }

  private buildLocalHistoryRecords(vault: VaultExtras, deviceId: string): SyncRecord[] {
    let rows: HistoryRow[] = [];
    try {
      rows = this.ctx.db.all<HistoryRow>(
        'SELECT id, url, title, favicon, visited_at, visit_count, transition FROM history ORDER BY visited_at DESC LIMIT ?',
        HISTORY_SYNC_LIMIT,
      );
    } catch {
      rows = [];
    }
    const out: SyncRecord[] = [];
    for (const row of rows) {
      const visitedAt = Number(row.visited_at) || 0;
      if (!row.url || !visitedAt) continue;
      const recordId = `${sha256Hex(row.url).slice(0, 12)}:${visitedAt}`;
      const key = syncRecordId('history', recordId);
      const cached = this.cache.get(key)?.record;
      if (cached) {
        out.push(cached);
        continue;
      }
      const payload: HistoryPayload = {
        url: row.url,
        title: row.title ?? '',
        favicon: row.favicon ?? null,
        visitedAt,
        visitCount: Number(row.visit_count) || 1,
        transition: row.transition ?? null,
      };
      const clock = { [deviceId]: this.nextLocalCounter() };
      const ciphertext = vault.sealForSync?.('history', recordId, payload, 1) ?? '';
      if (!ciphertext) continue;
      out.push({
        id: key,
        collection: 'history',
        recordId,
        version: 1,
        updatedAt: visitedAt,
        deleted: false,
        clock,
        ciphertext,
      });
    }
    return out;
  }

  private openTabsSnapshot(): Record<string, unknown>[] {
    try {
      const tabs = this.ctx.tabs?.list?.() ?? [];
      return tabs
        .filter((t) => !t.isPrivate && t.url && !t.url.startsWith('feverdream://'))
        .map((t) => ({ url: t.url, title: t.title, pinned: !!t.isPinned }));
    } catch {
      return [];
    }
  }

  private modsSnapshot(): { activeModId: string | null; enabledModIds: string[] } {
    const settings = this.ctx.settings.get();
    let enabledModIds: string[] = [];
    try {
      const mods = this.ctx.mods?.list?.() ?? [];
      enabledModIds = mods.filter((m) => m.enabled).map((m) => m.manifest?.id ?? '').filter(Boolean).sort();
    } catch {
      enabledModIds = [];
    }
    return { activeModId: settings.activeModId ?? null, enabledModIds };
  }

  // ---- applying merged records ------------------------------------------

  private applyMergedBookmarks(vault: VaultExtras, mergedRecords: SyncRecord[], built: Map<string, SyncRecord>): boolean {
    let changed = false;
    for (const record of mergedRecords) {
      const key = syncRecordId('bookmarks', record.recordId);
      const builtRecord = built.get(key);
      if (
        builtRecord &&
        builtRecord.deleted === record.deleted &&
        builtRecord.version === record.version &&
        builtRecord.updatedAt === record.updatedAt &&
        builtRecord.ciphertext === record.ciphertext
      ) {
        this.cache.set(key, { record });
        continue;
      }
      if (record.deleted) {
        try {
          const existing = this.ctx.db.get<{ id: string }>('SELECT id FROM bookmarks WHERE id = ?', record.recordId);
          if (existing) {
            this.ctx.db.run('DELETE FROM bookmarks WHERE id = ?', record.recordId);
            changed = true;
          }
        } catch (err) {
          log.warn('[sync] failed to delete bookmark:', (err as Error).message);
        }
        this.cache.set(key, { record });
        continue;
      }
      const payload =
        typeof vault.openForSync === 'function'
          ? vault.openForSync<BookmarkPayload>('bookmarks', record.recordId, record.ciphertext, record.version)
          : null;
      // Same rules as BookmarksRepo.replaceAll: a peer must not plant javascript:
      // bookmarks, and the canonical key keeps the url conflict check effective.
      if (!payload || typeof payload.url !== 'string' || !isSafeBookmarkUrl(payload.url)) {
        this.cache.set(key, { record });
        continue;
      }
      const url = bookmarkKey(payload.url) ?? payload.url.trim();
      const order = Number(payload.order);
      try {
        const conflict = this.ctx.db.get<{ id: string; updated_at: number }>(
          'SELECT id, updated_at FROM bookmarks WHERE url = ? AND id <> ?',
          url,
          record.recordId,
        );
        if (conflict) {
          if (Number(conflict.updated_at) >= record.updatedAt) {
            // Local bookmark with the same URL is newer; keep it.
            this.cache.set(key, { record });
            continue;
          }
          this.ctx.db.run('DELETE FROM bookmarks WHERE id = ?', conflict.id);
        }
        this.ctx.db.run(
          `INSERT INTO bookmarks(id, url, title, favicon, folder, sort_order, created_at, updated_at)
           VALUES(?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             url = excluded.url,
             title = excluded.title,
             favicon = excluded.favicon,
             folder = excluded.folder,
             sort_order = excluded.sort_order,
             updated_at = excluded.updated_at`,
          record.recordId,
          url,
          payload.title ?? '',
          payload.favicon ?? null,
          payload.folder ?? null,
          Number.isFinite(order) ? Math.max(0, Math.floor(order)) : 0,
          Number(payload.createdAt) || record.updatedAt,
          record.updatedAt,
        );
        changed = true;
      } catch (err) {
        log.warn('[sync] failed to upsert bookmark:', (err as Error).message);
      }
      this.cache.set(key, { record });
    }
    return changed;
  }

  private applyMergedSettings(vault: VaultExtras, mergedRecords: SyncRecord[], built: SyncRecord | null): boolean {
    let changed = false;
    for (const record of mergedRecords) {
      const key = syncRecordId('settings', record.recordId);
      if (record.deleted) continue;
      if (built && built.ciphertext === record.ciphertext && built.version === record.version && built.updatedAt === record.updatedAt) {
        this.cache.set(key, { record, plainHash: this.snapshotHash(this.settingsSnapshot()) });
        continue;
      }
      const payload =
        typeof vault.openForSync === 'function'
          ? vault.openForSync<Record<string, unknown>>('settings', record.recordId, record.ciphertext, record.version)
          : null;
      if (!payload || typeof payload !== 'object') continue;
      const patch: Partial<Settings> = {};
      const current = this.ctx.settings.get();
      for (const k of SETTINGS_SYNC_KEYS) {
        if (!(k in payload)) continue;
        // A value this build would reject (other version, damaged record) must not
        // reset the local preference to its default; valid legacy forms still apply.
        const value = syncedSettingValue(current, k as keyof Settings, (payload as Record<string, unknown>)[k]);
        if (value !== undefined) (patch as Record<string, unknown>)[k] = value;
      }
      if (Object.keys(patch).length > 0) {
        this.ctx.settings.set(patch);
        changed = true;
      }
      this.cache.set(key, { record, plainHash: this.snapshotHash(this.settingsSnapshot()) });
    }
    return changed;
  }

  private applyMergedHistory(vault: VaultExtras, mergedRecords: SyncRecord[]): boolean {
    let changed = false;
    for (const record of mergedRecords) {
      const key = syncRecordId('history', record.recordId);
      const cached = this.cache.get(key)?.record;
      if (cached && cached.ciphertext === record.ciphertext && cached.version === record.version) {
        this.cache.set(key, { record });
        continue;
      }
      this.cache.set(key, { record });
      if (record.deleted) continue;
      const payload =
        typeof vault.openForSync === 'function'
          ? vault.openForSync<HistoryPayload>('history', record.recordId, record.ciphertext, record.version)
          : null;
      if (!payload || !payload.url || !payload.visitedAt) continue;
      try {
        const exists = this.ctx.db.get<{ id: string }>(
          'SELECT id FROM history WHERE url = ? AND visited_at = ? LIMIT 1',
          payload.url,
          payload.visitedAt,
        );
        if (exists) continue;
        this.ctx.db.run(
          'INSERT OR IGNORE INTO history(id, url, title, favicon, visited_at, visit_count, transition) VALUES(?, ?, ?, ?, ?, ?, ?)',
          `sync:${record.recordId}`,
          payload.url,
          payload.title ?? '',
          payload.favicon ?? null,
          payload.visitedAt,
          Number(payload.visitCount) || 1,
          payload.transition ?? null,
        );
        changed = true;
      } catch (err) {
        log.warn('[sync] failed to insert synced history entry:', (err as Error).message);
      }
    }
    return changed;
  }

  // ---- main sync loop ----------------------------------------------------

  async syncNow(): Promise<SyncStatus> {
    await this.init();
    if (!this.isConnectedSync()) {
      this.setMeta('sync.lastError', 'Not connected');
      return this.status();
    }
    if (this.syncing) return this.status();
    this.syncing = true;
    this.ctx.bus.emit('sync:changed', {});
    try {
      await this.performSync();
    } finally {
      this.syncing = false;
      this.ctx.bus.emit('sync:changed', {});
    }
    return this.status();
  }

  private async performSync(): Promise<void> {
    const applied: string[] = [];
    try {
      const clientId = this.clientId();
      const refreshToken = await this.getRefreshToken();
      if (!refreshToken) throw new Error('Not connected');
      const tokens = await refreshAccessToken({ refreshToken, clientId, fetchFn: this.fetchFn });
      const drive = new DriveClient({ accessToken: tokens.accessToken, fetchFn: this.fetchFn });

      const metaResult = await this.reconcileVaultMeta(drive);
      if (!metaResult.ok) {
        this.setMeta('sync.lastError', metaResult.error ?? 'Vault metadata mismatch');
        return;
      }

      const deviceId = this.deviceId();
      const vaultService = this.ctx.vault;
      const vault = vaultService as unknown as VaultExtras;
      const unlocked = !!vaultService.getVek?.();
      const settings = this.ctx.settings.get();

      // Build local records for every collection we can manage right now.
      const localRecords: SyncRecord[] = [];
      if (typeof vault.getPasswordSyncRows === 'function') {
        localRecords.push(...pendingChangesFromRows(vault.getPasswordSyncRows()));
      }
      let builtBookmarks = new Map<string, SyncRecord>();
      let builtSettings: SyncRecord | null = null;
      let builtMods: SyncRecord | null = null;
      let builtOpenTabs: SyncRecord | null = null;

      if (unlocked && typeof vault.sealForSync === 'function' && typeof vault.openForSync === 'function') {
        const bookmarksBuilt = this.buildLocalBookmarkRecords(vault, deviceId);
        builtBookmarks = bookmarksBuilt.built;
        localRecords.push(...bookmarksBuilt.records);

        // A device that has never synced settings still has factory defaults; do
        // not let those defaults overwrite another device's synced settings.
        const snapshot = this.settingsSnapshot();
        const settingsKey = syncRecordId('settings', 'settings');
        const settingsUntouched = !this.cache.has(settingsKey) && this.isDefaultSettingsSnapshot(snapshot);
        if (!settingsUntouched) {
          builtSettings = this.buildSingleRecord(vault, deviceId, 'settings', 'settings', snapshot);
          if (builtSettings) localRecords.push(builtSettings);
        }

        if (settings.syncMods) {
          builtMods = this.buildSingleRecord(vault, deviceId, 'mods', 'installed', this.modsSnapshot());
          if (builtMods) localRecords.push(builtMods);
        }
        if (settings.syncHistory) {
          localRecords.push(...this.buildLocalHistoryRecords(vault, deviceId));
        }
        if (settings.syncOpenTabs) {
          builtOpenTabs = this.buildSingleRecord(vault, deviceId, 'openTabs', 'tabs', this.openTabsSnapshot());
          if (builtOpenTabs) localRecords.push(builtOpenTabs);
        }
      }

      // Fetch remote device bundles.
      const files = await drive.listAppDataFiles();
      const bundleFiles = files.filter((f) => typeof f.name === 'string' && isDeviceBundleFile(f.name));
      let merged = localRecords;
      for (const file of bundleFiles) {
        try {
          const content = await drive.getFileContent(file.id);
          if (!content) continue;
          const core = rustCore();
          if (core) {
            // Rust fast path: validate + merge in one native call; fall back
            // to the pure-TS implementation on any error.
            try {
              const out = JSON.parse(core.mergeBundleIntoLocal(JSON.stringify(merged), content)) as {
                merged: SyncRecord[];
                changed: boolean;
              };
              merged = out.merged;
              continue;
            } catch (err) {
              log.warn(`[sync] rust merge failed, falling back to TS for ${file.name}:`, (err as Error).message);
            }
          }
          const bundle = decodeBundle(content);
          merged = mergeBundleIntoLocal(merged, bundle, deviceId).merged;
        } catch (err) {
          log.warn(`[sync] skipping invalid remote bundle ${file.name}:`, (err as Error).message);
        }
      }

      // --- apply merged records ---
      const previousApplying = this.applyingRemote;
      this.applyingRemote = true;
      let passwordsChanged = false;
      try {
        const mergedPasswords = filterByCollection(merged, 'passwords');
        if (typeof vault.applyPasswordSync === 'function') {
          const before = new Map<string, string>();
          for (const row of vault.getPasswordSyncRows?.() ?? []) {
            before.set(row.recordId, `${row.ciphertext}|${row.version}|${row.deleted}|${row.updatedAt}|${row.clock}`);
          }
          const rows: VaultRecord[] = mergedPasswords.map((record) => ({
            id: syncRecordId(record.collection, record.recordId),
            collection: record.collection,
            recordId: record.recordId,
            ciphertext: record.ciphertext,
            version: record.version,
            deleted: record.deleted,
            updatedAt: record.updatedAt,
            clock: serializeClock(record.clock),
          }));
          vault.applyPasswordSync(rows, deviceId);
          for (const row of rows) {
            if (before.get(row.recordId) !== `${row.ciphertext}|${row.version}|${row.deleted}|${row.updatedAt}|${row.clock}`) {
              passwordsChanged = true;
              break;
            }
          }
          if (passwordsChanged) applied.push('passwords');
        }

        if (unlocked && typeof vault.sealForSync === 'function') {
          const mergedBookmarks = filterByCollection(merged, 'bookmarks');
          if (mergedBookmarks.length > 0) {
            if (this.applyMergedBookmarks(vault, mergedBookmarks, builtBookmarks)) applied.push('bookmarks');
          } else {
            // Keep tombstones for bookmarks that vanished locally even if no remote records.
            for (const record of builtBookmarks.values()) this.cache.set(record.id, { record });
          }

          const mergedSettings = filterByCollection(merged, 'settings');
          if (mergedSettings.length > 0) {
            if (this.applyMergedSettings(vault, mergedSettings, builtSettings)) applied.push('settings');
          } else if (builtSettings) {
            this.cache.set(builtSettings.id, { record: builtSettings, plainHash: this.snapshotHash(this.settingsSnapshot()) });
          }

          if (settings.syncMods) {
            const mergedMods = filterByCollection(merged, 'mods');
            for (const record of mergedMods) {
              const key = syncRecordId('mods', record.recordId);
              if (!record.deleted && typeof vault.openForSync === 'function') {
                const payload = vault.openForSync<Record<string, unknown>>('mods', record.recordId, record.ciphertext, record.version);
                if (payload) this.setMeta('sync.remoteMods', JSON.stringify(payload));
              }
              if (record.deleted) continue;
              if (
                builtMods &&
                builtMods.ciphertext === record.ciphertext &&
                builtMods.version === record.version &&
                builtMods.updatedAt === record.updatedAt
              ) {
                this.cache.set(key, { record, plainHash: this.snapshotHash(this.modsSnapshot()) });
              } else {
                this.cache.set(key, { record, plainHash: this.snapshotHash(this.modsSnapshot()) });
              }
            }
            if (mergedMods.length > 0) applied.push('mods');
            else if (builtMods) {
              this.cache.set(builtMods.id, { record: builtMods, plainHash: this.snapshotHash(this.modsSnapshot()) });
            }
          }

          if (settings.syncHistory) {
            const mergedHistory = filterByCollection(merged, 'history');
            const changed = this.applyMergedHistory(vault, mergedHistory);
            if (changed) applied.push('history');
          }

          if (settings.syncOpenTabs) {
            const mergedTabs = filterByCollection(merged, 'openTabs');
            for (const record of mergedTabs) {
              const key = syncRecordId('openTabs', record.recordId);
              if (record.deleted) continue;
              if (typeof vault.openForSync === 'function') {
                const payload = vault.openForSync<unknown>('openTabs', record.recordId, record.ciphertext, record.version);
                if (payload !== null) {
                  this.setMeta('sync.remoteOpenTabs', JSON.stringify(payload));
                  applied.push('openTabs');
                }
              }
              this.cache.set(key, { record, plainHash: this.snapshotHash(this.openTabsSnapshot()) });
            }
            if (builtOpenTabs && !mergedTabs.some((r) => r.recordId === builtOpenTabs!.recordId)) {
              this.cache.set(builtOpenTabs.id, {
                record: builtOpenTabs,
                plainHash: this.snapshotHash(this.openTabsSnapshot()),
              });
            }
          }
        }
      } finally {
        this.applyingRemote = previousApplying;
      }

      // --- build and upload this device's bundle ---
      const now = Date.now();
      const managed: SyncRecord[] = [...filterByCollection(merged, 'passwords')];
      if (unlocked && typeof vault.sealForSync === 'function') {
        managed.push(...filterByCollection(merged, 'bookmarks'));
        managed.push(...filterByCollection(merged, 'settings'));
        if (settings.syncMods) managed.push(...filterByCollection(merged, 'mods'));
        if (settings.syncHistory) managed.push(...filterByCollection(merged, 'history'));
        if (settings.syncOpenTabs) managed.push(...filterByCollection(merged, 'openTabs'));
      }
      const uploadRecords = pruneTombstones(managed, now);
      const bundle: RemoteBundle = {
        schemaVersion: 1,
        deviceId,
        deviceName: this.deviceName,
        generatedAt: now,
        records: sortRecords(uploadRecords),
        tombstones: tombstonesFromRecords(uploadRecords),
      };
      const fileName = deviceBundleName(deviceId);
      const existingFile = files.find((f) => f.name === fileName) ?? null;
      await drive.uploadText({
        name: fileName,
        content: encodeBundle(bundle),
        fileId: existingFile?.id,
      });

      this.setMeta('sync.lastSyncAt', String(now));
      this.setMeta('sync.pending', '0');
      this.setMeta('sync.lastError', '');
      this.setMeta('sync.vaultIdSent', this.readLocalVaultMeta()?.vaultId ?? '');

      for (const collection of applied) {
        try {
          this.options.onCollectionApplied?.(collection);
        } catch (err) {
          log.warn('[sync] onCollectionApplied callback failed:', (err as Error).message);
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (err instanceof DriveAuthError) {
        this.setMeta('sync.lastError', `Authentication failed: ${message}`);
      } else {
        this.setMeta('sync.lastError', message);
      }
      log.warn('[sync] sync failed:', message);
    }
  }
}

/** Exposed for tests and diagnostics. */
export const SYNC_SETTINGS_KEYS = SETTINGS_SYNC_KEYS;
export { DEVICE_BUNDLE_PREFIX, META_FILE_NAME };
