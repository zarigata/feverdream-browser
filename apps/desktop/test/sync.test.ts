import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Db } from '../src/main/db';
import { EventBus } from '../src/main/events';
import { SettingsServiceImpl } from '../src/main/settings';
import { VaultServiceImpl } from '../src/main/vault';
import { SyncServiceImpl } from '../src/main/sync';
import { decodeBundle } from '@feverdream/sync-core';
import { deviceBundleName, META_FILE_NAME } from '../src/main/drive';
import type { AppContext } from '../src/main/contracts';
import { FakeGoogle } from './fake-drive.test';

const PASSWORD = 'sync-test-master-password';
const createdDirs: string[] = [];

interface Device {
  name: string;
  dir: string;
  ctx: AppContext;
  vault: VaultServiceImpl;
  sync: SyncServiceImpl;
  db: Db;
  settings: SettingsServiceImpl;
  settingsPath: string;
  metaPath: string;
  bus: EventBus;
  applied: string[];
  tokens?: { accessToken: string; refreshToken: string; email: string };
}

function makeDevice(
  google: FakeGoogle,
  name: string,
  tokens?: { accessToken: string; refreshToken: string; email: string },
  clientId = 'test-client',
): Device {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `fd-sync-${name}-`));
  createdDirs.push(dir);
  const settingsPath = path.join(dir, 'settings.json');
  const metaPath = path.join(dir, 'vault.meta.json');
  const settings = new SettingsServiceImpl(settingsPath);
  const db = new Db(path.join(dir, 'feverdream.db'));
  const bus = new EventBus();
  const applied: string[] = [];
  const ctx = {
    bus,
    db,
    settings,
    settingsPath,
    windows: {},
    tabs: { list: () => [] as never[] },
    mods: { list: () => [] as never[] },
  } as unknown as AppContext;
  const vault = new VaultServiceImpl(ctx);
  (ctx as unknown as { vault: VaultServiceImpl }).vault = vault;
  const sync = new SyncServiceImpl(ctx, {
    vaultMetaPath: metaPath,
    fetchFn: google.fetchFn,
    clientId,
    deviceName: name,
    autoSync: false,
    onCollectionApplied: (c) => applied.push(c),
  });
  (ctx as unknown as { sync: SyncServiceImpl }).sync = sync;

  if (tokens) {
    db.run(
      "INSERT OR REPLACE INTO sync_meta(key, value) VALUES('sync.refreshTokenEnc', ?)",
      `plain:${tokens.refreshToken}`,
    );
    db.run(
      "INSERT OR REPLACE INTO sync_meta(key, value) VALUES('sync.account', ?)",
      JSON.stringify({ email: tokens.email, name: 'Test User', picture: null }),
    );
    settings.set({ syncEnabled: true });
  }

  return { name, dir, ctx, vault, sync, db, settings, settingsPath, metaPath, bus, applied, tokens };
}

/** Copy the vault meta file (plaintext KDF envelope) from one device to another. */
function copyVaultMeta(from: Device, to: Device): void {
  fs.copyFileSync(from.metaPath, to.metaPath);
}

/** Register a fake OAuth account whose tokens the fake Google recognizes. */
function makeAccount(google: FakeGoogle, id: string): { accessToken: string; refreshToken: string; email: string } {
  const accessToken = `access-${id}`;
  const refreshToken = `refresh-${id}`;
  const email = `${id}@gmail.com`;
  google.accessTokens.set(accessToken, email);
  google.refreshTokens.set(refreshToken, email);
  return { accessToken, refreshToken, email };
}

afterEach(() => {
  for (const dir of createdDirs.splice(0)) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
});

describe('Google Drive sync end-to-end', () => {
  it('syncs vault A -> second device B with the same vault meta and master password', async () => {
    const google = new FakeGoogle();
    const accountA = makeAccount(google, 'devA');
    const accountB = makeAccount(google, 'devB');

    const A = makeDevice(google, 'device-a', accountA);
    await A.vault.init();
    await A.vault.initVault(PASSWORD);
    const entry = await A.vault.addEntry({ title: 'GitHub', username: 'octo', password: 'pw-A-1', url: 'https://github.com' });
    await A.sync.init();

    const statusA1 = await A.sync.syncNow();
    expect(statusA1.lastError).toBeNull();
    expect(statusA1.syncing).toBe(false);
    expect(statusA1.lastSyncAt).toBeGreaterThan(0);
    expect(statusA1.connected).toBe(true);
    expect(statusA1.pendingChanges).toBe(0);
    expect(statusA1.accountEmail).toBe('devA@gmail.com');

    // Remote now has the vault meta (plaintext KDF material) + device-A bundle.
    const files = await new DriveClientHelper(google, accountA.accessToken).list();
    const names = files.map((f) => f.name).sort();
    expect(names).toContain(META_FILE_NAME);
    expect(names.some((n) => n.startsWith('feverdream.devices/') && n.endsWith('.fdbundle'))).toBe(true);

    // The uploaded bundle never leaks plaintext passwords.
    const bundleFile = files.find((f) => f.name === deviceBundleName(A.sync.status().deviceId))!;
    const rawBundle = google.files.get(bundleFile.id)!.content;
    expect(rawBundle).not.toContain('pw-A-1');
    expect(rawBundle).not.toContain('octo');
    expect(rawBundle).not.toContain('GitHub');
    const decoded = decodeBundle(rawBundle);
    expect(decoded.schemaVersion).toBe(1);
    expect(decoded.records.some((r) => r.collection === 'passwords' && r.recordId === entry.id)).toBe(true);

    // Device B starts with the vault meta copied from the shared drive (fresh install
    // bootstrap) and the same master password.
    const B = makeDevice(google, 'device-b', accountB);
    const remoteMetaFile = files.find((f) => f.name === META_FILE_NAME)!;
    fs.writeFileSync(B.metaPath, google.files.get(remoteMetaFile.id)!.content, 'utf8');
    await B.vault.init();
    await B.sync.init();
    expect(B.vault.status()).toMatchObject({ initialized: true, locked: true });

    const statusB1 = await B.sync.syncNow();
    expect(statusB1.lastError).toBeNull();
    // Before unlocking, B has the ciphertext rows but cannot read them.
    expect(B.vault.status().unlocked).toBe(false);
    expect(B.vault.entries()).toEqual([]);
    expect(B.vault.getPasswordSyncRows()).toHaveLength(1);

    // Unlock B with the same master password.
    await B.vault.unlock(PASSWORD);
    const entriesB = B.vault.entries();
    expect(entriesB.map((e) => e.title)).toEqual(['GitHub']);
    expect((await B.vault.getEntry(entry.id))?.password).toBe('pw-A-1');

    // Second sync on B while unlocked pulls bookmarks/settings too and uploads B's bundle.
    const statusB2 = await B.sync.syncNow();
    expect(statusB2.lastError).toBeNull();
    const filesAfterB = await new DriveClientHelper(google, accountB.accessToken).list();
    expect(filesAfterB.some((f) => f.name === deviceBundleName(B.sync.status().deviceId))).toBe(true);

    // A fresh local install with no meta downloads the remote meta on first sync.
    const C = makeDevice(google, 'device-c', accountB);
    await C.vault.init();
    await C.sync.init();
    expect(fs.existsSync(C.metaPath)).toBe(false);
    const statusC = await C.sync.syncNow();
    expect(statusC.lastError).toBeNull();
    expect(fs.existsSync(C.metaPath)).toBe(true);
    expect(C.vault.status().initialized).toBe(true);
    await C.vault.unlock(PASSWORD);
    await C.sync.syncNow();
    expect(C.vault.entries().map((e) => e.title)).toEqual(['GitHub']);

    // B's bundle carries the synced rows back; A sees no duplicates.
    await B.sync.syncNow();
    const statusA2 = await A.sync.syncNow();
    expect(statusA2.lastError).toBeNull();
    expect(A.vault.entries().map((e) => e.title)).toEqual(['GitHub']);
  });

  it('propagates new entries in both directions', async () => {
    const google = new FakeGoogle();
    const accountA = makeAccount(google, 'devA');
    const accountB = makeAccount(google, 'devB');

    const A = makeDevice(google, 'device-a', accountA);
    await A.vault.init();
    await A.vault.initVault(PASSWORD);
    const first = await A.vault.addEntry({ title: 'Initial', username: 'u1', password: 'p1', url: 'https://initial.example' });
    await A.sync.init();
    await A.sync.syncNow();

    const B = makeDevice(google, 'device-b', accountB);
    copyVaultMeta(A, B);
    await B.vault.init();
    await B.sync.init();
    // Sync while B is unlocked so bookmarks/settings/mods records are also pulled;
    // password rows themselves are always merged regardless of lock state.
    await B.vault.unlock(PASSWORD);
    await B.sync.syncNow();
    expect(B.vault.entries().map((e) => e.title)).toEqual(['Initial']);

    // B adds an entry and marks a local change for the debounced scheduler.
    const fromB = await B.vault.addEntry({ title: 'From B', username: 'ub', password: 'pb', url: 'https://b.example' });
    await B.sync.syncNow();
    expect((await B.sync.syncNow()).lastError).toBeNull();

    // A syncs and sees B's entry.
    const statusA = await A.sync.syncNow();
    expect(statusA.lastError).toBeNull();
    expect(A.vault.entries().map((e) => e.title).sort()).toEqual(['From B', 'Initial']);
    expect((await A.vault.getEntry(fromB.id))?.password).toBe('pb');
    expect((await A.vault.getEntry(first.id))?.password).toBe('p1');

    // B syncs again and still sees both (no dupes).
    await B.sync.syncNow();
    expect(B.vault.entries()).toHaveLength(2);
  });

  it('resolves concurrent password edits on different devices by keeping both', async () => {
    const google = new FakeGoogle();
    const accountA = makeAccount(google, 'devA');
    const accountB = makeAccount(google, 'devB');

    const A = makeDevice(google, 'device-a', accountA);
    await A.vault.init();
    await A.vault.initVault(PASSWORD);
    const entry = await A.vault.addEntry({ title: 'Shared', username: 'same-user', password: 'original-pw', url: 'https://shared.example' });
    await A.sync.init();
    await A.sync.syncNow();

    const B = makeDevice(google, 'device-b', accountB);
    copyVaultMeta(A, B);
    await B.vault.init();
    await B.sync.init();
    await B.vault.unlock(PASSWORD);
    await B.sync.syncNow();
    expect((await B.vault.getEntry(entry.id))?.password).toBe('original-pw');

    // Both devices edit the same record while offline (concurrent clocks).
    await A.vault.updateEntry(entry.id, { password: 'edited-on-A' });
    await B.vault.updateEntry(entry.id, { password: 'edited-on-B' });

    // B uploads first, then A uploads; both then pull each other's bundles.
    await B.sync.syncNow();
    await A.sync.syncNow();
    await B.sync.syncNow();
    await A.sync.syncNow();

    const entriesA = A.vault.entries();
    const entriesB = B.vault.entries();
    expect(entriesA).toHaveLength(2);
    expect(entriesB).toHaveLength(2);
    expect(entriesA.map((e) => e.id).sort()).toEqual(entriesB.map((e) => e.id).sort());

    // One entry keeps the original id, the other is a conflict copy.
    const a1 = await A.vault.getEntry(entry.id);
    const copySummaryA = entriesA.find((e) => e.id !== entry.id)!;
    expect(copySummaryA.id).toMatch(new RegExp(`^${entry.id}-conflict-`));
    expect(copySummaryA.title).toContain('conflict');
    const a2 = await A.vault.getEntry(copySummaryA.id);
    expect([a1?.password, a2?.password].sort()).toEqual(['edited-on-A', 'edited-on-B']);

    // Both devices converged on the same set of password values for the record.
    const passwordsFor = async (device: Device): Promise<string[]> => {
      const out: string[] = [];
      for (const summary of device.vault.entries()) {
        const full = await device.vault.getEntry(summary.id);
        if (full) out.push(full.password);
      }
      return out.sort();
    };
    expect(await passwordsFor(B)).toEqual(['edited-on-A', 'edited-on-B']);
    expect(await passwordsFor(A)).toEqual(['edited-on-A', 'edited-on-B']);
  });

  it('propagates deletions as tombstones', async () => {
    const google = new FakeGoogle();
    const accountA = makeAccount(google, 'devA');
    const accountB = makeAccount(google, 'devB');

    const A = makeDevice(google, 'device-a', accountA);
    await A.vault.init();
    await A.vault.initVault(PASSWORD);
    const doomed = await A.vault.addEntry({ title: 'Doomed', username: 'u', password: 'p', url: 'https://doomed.example' });
    const keeper = await A.vault.addEntry({ title: 'Keeper', username: 'u', password: 'p', url: 'https://keeper.example' });
    await A.sync.init();
    await A.sync.syncNow();

    const B = makeDevice(google, 'device-b', accountB);
    copyVaultMeta(A, B);
    await B.vault.init();
    await B.sync.init();
    await B.vault.unlock(PASSWORD);
    await B.sync.syncNow();
    expect(B.vault.entries()).toHaveLength(2);

    // Delete on A, sync on both.
    await A.vault.deleteEntry(doomed.id);
    await A.sync.syncNow();
    await B.sync.syncNow();

    expect(await B.vault.getEntry(doomed.id)).toBeNull();
    expect(B.vault.entries().map((e) => e.title)).toEqual(['Keeper']);
    expect((await B.vault.getEntry(keeper.id))?.password).toBe('p');

    // B's bundle now carries the deletion too; A still shows only the keeper.
    await B.sync.syncNow();
    await A.sync.syncNow();
    expect(A.vault.entries().map((e) => e.title)).toEqual(['Keeper']);

    // The tombstone row is preserved in both local databases.
    const tombstoneA = A.db.get<{ deleted: number }>('SELECT deleted FROM vault_records WHERE record_id = ?', doomed.id);
    expect(tombstoneA?.deleted).toBe(1);
    const tombstoneB = B.db.get<{ deleted: number }>('SELECT deleted FROM vault_records WHERE record_id = ?', doomed.id);
    expect(tombstoneB?.deleted).toBe(1);
  });

  it('syncs bookmarks with encryption and history disabled', async () => {
    const google = new FakeGoogle();
    const accountA = makeAccount(google, 'devA');
    const accountB = makeAccount(google, 'devB');

    const A = makeDevice(google, 'device-a', accountA);
    await A.vault.init();
    await A.vault.initVault(PASSWORD);
    await A.sync.init();
    A.settings.set({ syncHistory: false, syncOpenTabs: false, syncMods: true });
    const now = Date.now();
    A.db.run(
      'INSERT INTO bookmarks(id, url, title, favicon, folder, sort_order, created_at, updated_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?)',
      'bm-1',
      'https://example.com/docs',
      'Example Docs',
      null,
      'Work',
      1,
      now,
      now,
    );
    A.db.run(
      'INSERT INTO history(id, url, title, favicon, visited_at, visit_count, transition) VALUES(?, ?, ?, ?, ?, ?, ?)',
      'h-local',
      'https://secret-history.example',
      'Secret History',
      null,
      now,
      1,
      'link',
    );
    await A.sync.syncNow();

    // Remote bundle has the encrypted bookmark but zero history records.
    const bundleFile = [...google.files.values()].find((f) => f.name === deviceBundleName(A.sync.status().deviceId))!;
    const bundle = decodeBundle(bundleFile.content);
    expect(bundle.records.some((r) => r.collection === 'bookmarks' && r.recordId === 'bm-1')).toBe(true);
    expect(bundle.records.some((r) => r.collection === 'history')).toBe(false);
    expect(bundleFile.content).not.toContain('Example Docs');
    expect(bundleFile.content).not.toContain('https://example.com/docs');
    expect(bundleFile.content).not.toContain('Secret History');

    const B = makeDevice(google, 'device-b', accountB);
    copyVaultMeta(A, B);
    await B.vault.init();
    await B.sync.init();
    B.settings.set({ syncHistory: false });
    await B.vault.unlock(PASSWORD);
    await B.sync.syncNow();
    // A had no password entries (only a bookmark) and history was off.
    expect(B.applied).not.toContain('passwords');
    expect(B.applied).not.toContain('history');
    expect(B.applied).toContain('bookmarks');

    const bm = B.db.get<{ id: string; url: string; title: string; folder: string; sort_order: number }>(
      'SELECT id, url, title, folder, sort_order FROM bookmarks WHERE id = ?',
      'bm-1',
    );
    expect(bm).toMatchObject({ id: 'bm-1', url: 'https://example.com/docs', title: 'Example Docs', folder: 'Work', sort_order: 1 });
    // History stayed local-only.
    const hist = B.db.get<{ count: number }>('SELECT COUNT(*) AS count FROM history');
    expect(hist?.count).toBe(0);
  });

  it('syncs settings and handles same-vault vs different-vault remote metadata', async () => {
    const google = new FakeGoogle();
    const accountA = makeAccount(google, 'devA');
    const accountOther = makeAccount(google, 'devOther');

    const A = makeDevice(google, 'device-a', accountA);
    await A.vault.init();
    await A.vault.initVault(PASSWORD);
    A.settings.set({ themeId: 'solarized-dark', accentColor: '#00ffaa', showBookmarksBar: false });
    await A.sync.init();
    await A.sync.syncNow();

    // Device B with a DIFFERENT locally initialized vault cannot sync against A's remote.
    const Other = makeDevice(google, 'device-other', accountOther);
    await Other.vault.init();
    await Other.vault.initVault('another-master-password');
    await Other.sync.init();
    const conflictStatus = await Other.sync.syncNow();
    expect(conflictStatus.lastError).toBe('Remote vault belongs to a different vault');
    expect(Other.vault.status().initialized).toBe(true);
    // Remote files untouched by the failed sync.
    expect([...google.files.values()].some((f) => f.name === META_FILE_NAME)).toBe(true);

    // Device B with a matching vault receives A's settings on an unlocked sync.
    const B = makeDevice(google, 'device-b', accountA);
    copyVaultMeta(A, B);
    await B.vault.init();
    await B.sync.init();
    // B boots with default settings; after syncing it converges on a single
    // deterministic settings record (A's newer snapshot).
    await B.vault.unlock(PASSWORD);
    const status = await B.sync.syncNow();
    expect(status.lastError).toBeNull();
    expect(B.settings.get().themeId).toBe('solarized-dark');
    expect(B.settings.get().showBookmarksBar).toBe(false);
    // Local-only settings never travel in the bundle.
    const merged = decodeBundle([...google.files.values()].find((f) => f.name === deviceBundleName(B.sync.status().deviceId))!.content);
    const settingsRecords = merged.records.filter((r) => r.collection === 'settings');
    expect(settingsRecords).toHaveLength(1);
    expect(settingsRecords[0].recordId).toBe('settings');
    expect(merged.records.some((r) => r.collection === 'mods')).toBe(true);
  });

  it('connect() runs the OAuth loopback flow, stores the account and syncs', async () => {
    const google = new FakeGoogle();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sync-connect-'));
    createdDirs.push(dir);
    const settingsPath = path.join(dir, 'settings.json');
    const metaPath = path.join(dir, 'vault.meta.json');
    const settings = new SettingsServiceImpl(settingsPath);
    const db = new Db(path.join(dir, 'feverdream.db'));
    const bus = new EventBus();
    const ctx = {
      bus,
      db,
      settings,
      settingsPath,
      windows: {},
      tabs: { list: () => [] as never[] },
      mods: { list: () => [] as never[] },
    } as unknown as AppContext;
    const vault = new VaultServiceImpl(ctx);
    (ctx as unknown as { vault: VaultServiceImpl }).vault = vault;
    let openedAuthUrl = '';
    const sync = new SyncServiceImpl(ctx, {
      vaultMetaPath: metaPath,
      fetchFn: google.fetchFn,
      clientId: 'desktop-client',
      autoSync: false,
      openExternal: async (url) => {
        openedAuthUrl = url;
        const parsed = new URL(url);
        const redirectUri = parsed.searchParams.get('redirect_uri')!;
        const state = parsed.searchParams.get('state')!;
        google.issueAuthCode('connect-code', redirectUri, parsed.searchParams.get('code_challenge')!);
        setTimeout(() => {
          void fetch(`${redirectUri}?code=connect-code&state=${encodeURIComponent(state)}`).catch(() => undefined);
        }, 10);
      },
    });

    await vault.init();
    await vault.initVault(PASSWORD);
    await vault.addEntry({ title: 'Connected Entry', username: 'u', password: 'p', url: 'https://connected.example' });

    const status = await sync.connect();
    expect(openedAuthUrl).toContain('https://accounts.google.com/o/oauth2/v2/auth?');
    expect(status.connected).toBe(true);
    expect(status.configured).toBe(true);
    expect(status.lastError).toBeNull();
    expect(status.accountEmail).toBe('user-connect-code@gmail.com');
    expect(status.lastSyncAt).toBeGreaterThan(0);
    const account = await sync.account();
    expect(account).toMatchObject({ email: 'user-connect-code@gmail.com', name: 'Test User' });

    // Refresh token is stored (plain fallback in Node) and never exposed in status.
    const stored = db.get<{ value: string }>("SELECT value FROM sync_meta WHERE key = 'sync.refreshTokenEnc'")?.value;
    expect(stored).toBe('plain:refresh-connect-code');
    expect(settings.get().syncEnabled).toBe(true);
    expect([...google.files.values()].some((f) => f.name === META_FILE_NAME)).toBe(true);
    expect([...google.files.values()].some((f) => f.name === deviceBundleName(status.deviceId))).toBe(true);

    // disconnect() revokes and clears local auth state.
    const disconnected = await sync.disconnect();
    expect(disconnected.connected).toBe(false);
    expect(disconnected.accountEmail).toBeNull();
    expect(google.revoked.has('refresh-connect-code')).toBe(true);
    expect(await sync.account()).toEqual({ email: null, name: null, picture: null });
    expect(sync.isConnected()).toBe(false);

    // syncNow without a connection records a soft error instead of throwing.
    const offline = await sync.syncNow();
    expect(offline.lastError).toBe('Not connected');
    expect(offline.connected).toBe(false);
  });

  it('disconnect({ deleteRemote: true }) removes only feverdream.* files from appDataFolder', async () => {
    const google = new FakeGoogle();
    const accountA = makeAccount(google, 'devA');
    const A = makeDevice(google, 'device-a', accountA);
    await A.vault.init();
    await A.vault.initVault(PASSWORD);
    await A.sync.init();
    await A.sync.syncNow();
    google.files.set('foreign-file', {
      id: 'foreign-file',
      name: 'other-app.json',
      content: 'keep me',
      modifiedTime: new Date().toISOString(),
      md5Checksum: 'x',
    });
    const before = [...google.files.values()].map((f) => f.name);
    expect(before).toContain(META_FILE_NAME);

    const status = await A.sync.disconnect({ deleteRemote: true });
    expect(status.connected).toBe(false);
    const remaining = [...google.files.values()].map((f) => f.name);
    expect(remaining).toEqual(['other-app.json']);
  });

  it('configure() updates settings and status; connect throws without a client id', async () => {
    const google = new FakeGoogle();
    const account = makeAccount(google, 'devA');
    const A = makeDevice(google, 'device-a', account, '');
    await A.sync.init();
    const prevEnv = process.env.FEVERDREAM_GOOGLE_CLIENT_ID;
    delete process.env.FEVERDREAM_GOOGLE_CLIENT_ID;
    try {
      const status = await A.sync.configure({
        clientId: '',
        history: true,
        openTabs: true,
        mods: false,
        intervalMinutes: 15,
      });
      expect(status.configured).toBe(false);
      expect(A.settings.get()).toMatchObject({
        syncHistory: true,
        syncOpenTabs: true,
        syncMods: false,
        syncIntervalMinutes: 15,
      });
      await expect(A.sync.connect()).rejects.toThrow(/client ID/i);

      const configured = await A.sync.configure({ clientId: 'abc.apps.googleusercontent.com' });
      expect(configured.configured).toBe(true);

      const defaults = await A.sync.configure({ intervalMinutes: -5 });
      expect(defaults.configured).toBe(true);
      expect(A.settings.get().syncIntervalMinutes).toBe(0);
    } finally {
      if (prevEnv === undefined) delete process.env.FEVERDREAM_GOOGLE_CLIENT_ID;
      else process.env.FEVERDREAM_GOOGLE_CLIENT_ID = prevEnv;
    }
  });

  it('tracks pending changes and sync errors without throwing', async () => {
    const google = new FakeGoogle();
    const accountA = makeAccount(google, 'devA');
    const A = makeDevice(google, 'device-a', accountA);
    await A.vault.init();
    await A.vault.initVault(PASSWORD);
    await A.sync.init();
    const events: number[] = [];
    A.bus.on('sync:changed', () => events.push(1));

    // initVault itself contributes one pending password change.
    expect(A.sync.status().pendingChanges).toBe(1);
    A.vault.addEntry({ title: 'x', username: 'u', password: 'p' }).catch(() => undefined);
    await new Promise((r) => setTimeout(r, 0));
    // onLocalChange is wired by the app (index.ts); simulate it here.
    A.sync.onLocalChange('passwords');
    expect(A.sync.status().pendingChanges).toBe(2);
    A.sync.onLocalChange('passwords');
    expect(A.sync.status().pendingChanges).toBe(3);

    // Revoke the refresh token server-side: sync fails gracefully with lastError set.
    google.refreshTokens.delete(accountA.refreshToken);
    const failed = await A.sync.syncNow();
    expect(failed.syncing).toBe(false);
    expect(failed.lastError).toMatch(/Token refresh failed/i);
    expect(events.length).toBeGreaterThan(0);

    // Restoring the token and syncing clears the error and pending counter.
    google.refreshTokens.set(accountA.refreshToken, accountA.email);
    const ok = await A.sync.syncNow();
    expect(ok.lastError).toBeNull();
    expect(ok.pendingChanges).toBe(0);

    await A.sync.shutdown();
  });
});

class DriveClientHelper {
  constructor(
    private readonly google: FakeGoogle,
    private readonly token: string,
  ) {}
  async list() {
    const { DriveClient } = await import('../src/main/drive');
    return new DriveClient({ accessToken: this.token, fetchFn: this.google.fetchFn }).listAppDataFiles();
  }
}
