import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { recordAad, sealJson } from '@feverdream/crypto';
import { Db } from '../src/main/db';
import { EventBus } from '../src/main/events';
import { SettingsServiceImpl } from '../src/main/settings';
import { VaultServiceImpl } from '../src/main/vault';
import type { AppContext } from '../src/main/contracts';

const PASSWORD = 'correct-horse-battery-staple';

const createdDirs: string[] = [];

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-vault-test-'));
  createdDirs.push(dir);
  const settingsPath = path.join(dir, 'settings.json');
  const settings = new SettingsServiceImpl(settingsPath);
  const db = new Db(path.join(dir, 'vault.db'));
  const bus = new EventBus();
  const ctx = {
    bus,
    db,
    settings,
    settingsPath,
    windows: {},
    tabs: { list: () => [] },
    mods: { list: () => [] },
  } as unknown as AppContext;
  const vault = new VaultServiceImpl(ctx);
  (ctx as unknown as { vault: VaultServiceImpl }).vault = vault;
  return { dir, ctx, vault, db, settings, bus, settingsPath, metaPath: path.join(dir, 'vault.meta.json') };
}

afterEach(() => {
  vi.useRealTimers();
  for (const dir of createdDirs.splice(0)) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
});

describe('VaultServiceImpl', () => {
  it('survives double unlock, wrong password while unlocked, and lock/unlock cycle', async () => {
    const { vault } = setup();
    await vault.init();
    await vault.initVault(PASSWORD);
    // Equivalent sequences must converge: unlock, unlock, wrong, lock, unlock.
    await vault.unlock(PASSWORD);
    await vault.unlock(PASSWORD);
    await expect(vault.unlock('wrong-password')).rejects.toThrow('Invalid master password');
    expect(vault.status().unlocked).toBe(true);
    await vault.lock();
    expect(vault.status().locked).toBe(true);
    await expect(vault.unlock('wrong-password')).rejects.toThrow('Invalid master password');
    expect(vault.status().locked).toBe(true);
    await vault.unlock(PASSWORD);
    expect(vault.status().unlocked).toBe(true);
    await vault.setAutoLock(-1);
    expect(vault.status().autoLockMinutes).toBe(0);
  });

  it('initializes, unlocks, persists entries and encrypts at rest', async () => {
    const { vault, db, bus } = setup();
    const events: string[] = [];
    bus.on('vault:changed', () => events.push('changed'));
    bus.on('vault:locked', () => events.push('locked'));

    await vault.init();
    expect(vault.status()).toMatchObject({
      initialized: false,
      locked: true,
      unlocked: false,
      entryCount: 0,
      hasRecovery: false,
      keychainAvailable: false,
      lastUnlockError: null,
    });
    expect(vault.entries()).toEqual([]);

    const { recoveryCode } = await vault.initVault(PASSWORD);
    expect(recoveryCode).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4})+$/);
    expect(vault.status()).toMatchObject({ initialized: true, unlocked: true, locked: false, hasRecovery: true });
    await expect(vault.initVault(PASSWORD)).rejects.toThrow(/already initialized/i);

    const entry = await vault.addEntry({
      title: 'GitHub',
      username: 'octocat',
      password: 's3cr3t-p@ss',
      url: 'https://github.com/login',
      notes: 'work account',
      folder: 'Dev',
    });
    expect(entry.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(entry.version).toBe(1);

    const summaries = vault.entries();
    expect(summaries).toHaveLength(1);
    expect(summaries[0]).toMatchObject({ id: entry.id, title: 'GitHub', username: 'octocat', hasPassword: true });
    expect(vault.status().entryCount).toBe(1);

    expect(await vault.getEntry(entry.id)).toMatchObject({
      id: entry.id,
      title: 'GitHub',
      username: 'octocat',
      password: 's3cr3t-p@ss',
      url: 'https://github.com/login',
      notes: 'work account',
      folder: 'Dev',
    });

    // Encryption at rest: no plaintext PII anywhere in the stored row.
    const rawRow = db.get<{ ciphertext: string; clock: string; collection: string; version: number }>(
      'SELECT ciphertext, clock, collection, version FROM vault_records WHERE record_id = ?',
      entry.id,
    );
    expect(rawRow?.collection).toBe('passwords');
    expect(rawRow?.ciphertext.startsWith('FD1.')).toBe(true);
    expect(rawRow?.ciphertext).not.toContain('s3cr3t-p@ss');
    expect(rawRow?.ciphertext).not.toContain('octocat');
    expect(rawRow?.ciphertext).not.toContain('GitHub');
    const clock = JSON.parse(rawRow!.clock) as Record<string, number>;
    expect(Object.keys(clock)).toHaveLength(1);
    expect(Object.values(clock)[0]).toBeGreaterThan(0);

    // Lock clears the key and blocks access.
    const vekRef = vault.getVek()!;
    expect(vekRef).toHaveLength(32);
    await vault.lock();
    expect(vekRef.every((b) => b === 0)).toBe(true);
    expect(vault.getVek()).toBeNull();
    expect(vault.status()).toMatchObject({ locked: true, unlocked: false });
    expect(vault.entries()).toEqual([]);
    await expect(vault.getEntry(entry.id)).rejects.toThrow(/vault locked/i);
    await expect(vault.addEntry({ title: 'x', username: 'x', password: 'x' })).rejects.toThrow(/vault locked/i);
    expect(events).toContain('locked');
    expect(events).toContain('changed');

    // Wrong password is rejected and recorded.
    await expect(vault.unlock('definitely-wrong')).rejects.toThrow(/invalid master password/i);
    expect(vault.status().lastUnlockError).toBe('Invalid master password');
    expect(vault.status().unlocked).toBe(false);

    // Correct password unlocks.
    const unlocked = await vault.unlock(PASSWORD);
    expect(unlocked.unlocked).toBe(true);
    expect(unlocked.lastUnlockError).toBeNull();
    expect(vault.entries()).toHaveLength(1);
    expect((await vault.getEntry(entry.id))?.password).toBe('s3cr3t-p@ss');
  });

  it('unlocks is rejected before initialization', async () => {
    const { vault } = setup();
    await vault.init();
    await expect(vault.unlock(PASSWORD)).rejects.toThrow(/not initialized/i);
  });

  it('updates and deletes entries with monotonic versions and clocks', async () => {
    const { vault, db } = setup();
    await vault.init();
    await vault.initVault(PASSWORD);
    const first = await vault.addEntry({ title: 'Bank', username: 'me', password: 'old-pass', url: 'https://bank.example' });
    const second = await vault.addEntry({ title: 'Mail', username: 'me2', password: 'pw2', url: 'https://mail.example' });

    const updated = await vault.updateEntry(first.id, { title: 'Bank (new)', password: 'new-pass' });
    expect(updated.version).toBe(2);
    expect(updated.username).toBe('me');
    expect(updated.title).toBe('Bank (new)');
    expect((await vault.getEntry(first.id))?.password).toBe('new-pass');

    const row = db.get<{ version: number; clock: string }>('SELECT version, clock FROM vault_records WHERE record_id = ?', first.id);
    expect(row?.version).toBe(2);
    const clock = JSON.parse(row!.clock) as Record<string, number>;
    expect(Object.values(clock)[0]).toBeGreaterThanOrEqual(2);

    await vault.updateEntry(first.id, { title: 'Bank v3' });
    expect((await vault.getEntry(first.id))?.version).toBe(3);

    await vault.deleteEntry(second.id);
    expect(await vault.getEntry(second.id)).toBeNull();
    expect(vault.entries().map((e) => e.id)).toEqual([first.id]);
    expect(vault.status().entryCount).toBe(1);

    const deletedRow = db.get<{ deleted: number; ciphertext: string }>(
      'SELECT deleted, ciphertext FROM vault_records WHERE record_id = ?',
      second.id,
    );
    expect(deletedRow?.deleted).toBe(1);
    // Tombstone keeps the sealed ciphertext for sync integrity.
    expect(deletedRow?.ciphertext).toContain('FD1.');

    // Deleting a missing entry is a no-op; updating one throws.
    await vault.deleteEntry('missing-id');
    await expect(vault.updateEntry('missing-id', { title: 'x' })).rejects.toThrow(/not found/i);
    expect(await vault.getEntry('missing-id')).toBeNull();
  });

  it('finds entries by domain for a URL', async () => {
    const { vault } = setup();
    await vault.init();
    await vault.initVault(PASSWORD);
    await vault.addEntry({ title: 'Zeta', username: 'z', password: 'p', url: 'https://accounts.google.com/signin' });
    await vault.addEntry({ title: 'Alpha', username: 'a', password: 'p', url: 'https://mail.google.com' });
    await vault.addEntry({ title: 'Sub', username: 's', password: 'p', url: 'https://sub.example.com/login' });
    await vault.addEntry({ title: 'No URL', username: 'n', password: 'p' });

    const google = vault.findForUrl('https://www.google.com/search?q=x');
    expect(google.map((e) => e.title)).toEqual(['Alpha', 'Zeta']);
    expect(vault.findForUrl('https://EXAMPLE.com/account').map((e) => e.title)).toEqual(['Sub']);
    expect(vault.findForUrl('https://unmatched.test')).toEqual([]);
    expect(vault.findForUrl('')).toEqual([]);

    await vault.lock();
    expect(vault.findForUrl('https://mail.google.com')).toEqual([]);
  });

  it('persists meta across restarts and survives lock/unlock', async () => {
    const env = setup();
    await env.vault.init();
    await env.vault.initVault(PASSWORD);
    const entry = await env.vault.addEntry({ title: 'Persisted', username: 'u', password: 'p', url: 'https://persist.example' });
    await env.vault.lock();

    // Fresh service instance on the same files.
    const restarted = new VaultServiceImpl(env.ctx, env.metaPath);
    await restarted.init();
    expect(restarted.status()).toMatchObject({ initialized: true, locked: true, hasRecovery: true });
    expect(restarted.status().entryCount).toBe(1);
    await expect(restarted.unlock('wrong-password-here')).rejects.toThrow(/invalid master password/i);
    await restarted.unlock(PASSWORD);
    expect((await restarted.getEntry(entry.id))?.title).toBe('Persisted');

    const meta = JSON.parse(fs.readFileSync(env.metaPath, 'utf8')) as { schema: number; vaultId: string; recovery: unknown };
    expect(meta.schema).toBe(1);
    expect(meta.vaultId).toMatch(/^[0-9a-f]{32}$/);
    expect(meta.recovery).toBeTruthy();
    // The meta file never stores the master password.
    expect(fs.readFileSync(env.metaPath, 'utf8')).not.toContain(PASSWORD);
  });

  it('changes the master password without re-encrypting records', async () => {
    const { vault } = setup();
    await vault.init();
    await vault.initVault(PASSWORD);
    const entry = await vault.addEntry({ title: 'Site', username: 'u', password: 'keep-me', url: 'https://site.example' });

    await expect(vault.changePassword('wrong-current', 'new-password-1')).rejects.toThrow();
    await vault.changePassword(PASSWORD, 'new-password-123');
    expect(vault.status().unlocked).toBe(true);
    expect((await vault.getEntry(entry.id))?.password).toBe('keep-me');

    await vault.lock();
    await expect(vault.unlock(PASSWORD)).rejects.toThrow(/invalid master password/i);
    await vault.unlock('new-password-123');
    expect((await vault.getEntry(entry.id))?.password).toBe('keep-me');
    await expect(vault.changePassword('new-password-123', 'short')).rejects.toThrow(/at least 8/i);
  });

  it('recovers access with the recovery code and sets a new password', async () => {
    const { vault, db } = setup();
    await vault.init();
    const { recoveryCode } = await vault.initVault(PASSWORD);
    const entry = await vault.addEntry({ title: 'Recoverable', username: 'u', password: 'still-here', url: 'https://rec.example' });
    await vault.lock();

    await expect(vault.recover('AAAA-BBBB-CCCC-DDDD', 'new-password-123')).rejects.toThrow();
    await vault.recover(recoveryCode, 'recovered-pass-1');
    expect(vault.status()).toMatchObject({ unlocked: true, hasRecovery: false });
    expect((await vault.getEntry(entry.id))?.password).toBe('still-here');

    await vault.lock();
    await expect(vault.unlock(PASSWORD)).rejects.toThrow(/invalid master password/i);
    await vault.unlock('recovered-pass-1');
    expect(vault.entries()).toHaveLength(1);

    // Recovery slot is single-use.
    await expect(vault.recover(recoveryCode, 'another-pass-12')).rejects.toThrow(/no recovery code/i);

    // Old wrapped VEK rows remain decryptable: version/clock untouched.
    const row = db.get<{ version: number }>('SELECT version FROM vault_records WHERE record_id = ?', entry.id);
    expect(row?.version).toBe(1);
  });

  it('imports Chrome/Brave and Bitwarden CSV exports and round-trips exportCsv', async () => {
    const { vault } = setup();
    await vault.init();
    await vault.initVault(PASSWORD);

    const chromeCsv = [
      'name,url,username,password,note',
      'GitHub,https://github.com,octo,"pa,ss""word",work note',
      'NoPass,https://example.com,,,only note',
      '',
      'Mail,https://mail.google.com,me@x.com,pw123,',
    ].join('\n');
    const chromeSummary = await vault.importCsv(chromeCsv);
    expect(chromeSummary.passwords).toBe(2);
    expect(chromeSummary.skipped).toBe(1);
    expect(chromeSummary.bookmarks).toBe(0);
    expect(chromeSummary.history).toBe(0);
    expect(chromeSummary.settings).toBe(0);
    expect(chromeSummary.errors).toEqual([]);

    const entries = vault.entries();
    expect(entries.map((e) => e.title).sort()).toEqual(['GitHub', 'Mail']);
    const github = entries.find((e) => e.title === 'GitHub')!;
    expect((await vault.getEntry(github.id))?.password).toBe('pa,ss"word');
    expect((await vault.getEntry(github.id))?.notes).toBe('work note');

    const bitwardenCsv = [
      'folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password',
      'Social,0,login,Twitter,my note,,0,https://twitter.com,alice,secret-tw',
      ',0,note,Just a note,,,0,,,',
    ].join('\r\n');
    const bwSummary = await vault.importCsv(bitwardenCsv);
    expect(bwSummary.passwords).toBe(1);
    expect(bwSummary.skipped).toBe(1);
    const twitter = vault.entries().find((e) => e.title === 'Twitter')!;
    expect(twitter.folder).toBe('Social');
    expect((await vault.getEntry(twitter.id))?.username).toBe('alice');
    expect((await vault.getEntry(twitter.id))?.password).toBe('secret-tw');

    const badSummary = await vault.importCsv('foo,bar,baz\n1,2,3');
    expect(badSummary.passwords).toBe(0);
    expect(badSummary.skipped).toBe(1);
    expect(badSummary.errors.length).toBe(1);

    const exported = await vault.exportCsv();
    expect(exported).toBeTruthy();
    expect(exported!.split(/\r?\n/)[0]).toBe('name,url,username,password,note,folder');
    expect(exported).toContain('"pa,ss""word"');
    expect(exported).toContain('secret-tw');

    // Import the exported CSV into a fresh vault: passwords survive quoting.
    const other = setup();
    await other.vault.init();
    await other.vault.initVault(PASSWORD);
    const roundTrip = await other.vault.importCsv(exported!);
    expect(roundTrip.passwords).toBe(3);
    expect(roundTrip.skipped).toBe(0);
    const copy = other.vault.entries().find((e) => e.title === 'GitHub')!;
    expect((await other.vault.getEntry(copy.id))?.password).toBe('pa,ss"word');

    await vault.lock();
    expect(await vault.exportCsv()).toBeNull();
    await expect(vault.importCsv(chromeCsv)).rejects.toThrow(/vault locked/i);
  });

  it('exports an encrypted backup that never contains plaintext', async () => {
    const { vault } = setup();
    await vault.init();
    await vault.initVault(PASSWORD);
    const entry = await vault.addEntry({ title: 'Secret Site', username: 'user@example.com', password: 'top-secret-pw', url: 'https://s.example' });

    const backupRaw = await vault.exportBackup();
    expect(backupRaw).toBeTruthy();
    const backup = JSON.parse(backupRaw!) as {
      format: string;
      version: number;
      meta: { vaultId: string; wrappedVek: { ct: string }; authProof: string };
      rows: { recordId: string; ciphertext: string; deleted: boolean; version: number; clock: string }[];
    };
    expect(backup.format).toBe('feverdream-vault-backup');
    expect(backup.version).toBe(1);
    expect(backup.meta.vaultId).toMatch(/^[0-9a-f]{32}$/);
    expect(backup.meta.wrappedVek.ct).toBeTruthy();
    expect(backup.rows).toHaveLength(1);
    expect(backup.rows[0].recordId).toBe(entry.id);
    expect(backupRaw).not.toContain('top-secret-pw');
    expect(backupRaw).not.toContain('user@example.com');
    expect(backupRaw).not.toContain('Secret Site');
    expect(Buffer.from(backup.rows[0].ciphertext, 'base64').toString('utf8').startsWith('FD1.')).toBe(true);

    await vault.lock();
    expect(await vault.exportBackup()).toBeNull();
  });

  it('seals/opens values for sync collections with record-bound AAD', async () => {
    const { vault } = setup();
    await vault.init();
    await vault.initVault(PASSWORD);

    const sealed = vault.sealForSync('bookmarks', 'bm-1', { url: 'https://a.example' }, 2);
    expect(sealed).toBeTruthy();
    expect(vault.openForSync<{ url: string }>('bookmarks', 'bm-1', sealed!, 2)).toEqual({ url: 'https://a.example' });
    // Wrong record, collection or version fails to open.
    expect(vault.openForSync('bookmarks', 'bm-2', sealed!, 2)).toBeNull();
    expect(vault.openForSync('settings', 'bm-1', sealed!, 2)).toBeNull();
    expect(vault.openForSync('bookmarks', 'bm-1', sealed!, 3)).toBeNull();

    const sealedString = vault.sealStringForSync('history', 'h1', 'payload', 1);
    expect(sealedString).toBeTruthy();
    expect(vault.openStringForSync('history', 'h1', sealedString!, 1)).toBe('payload');
    expect(vault.openStringForSync('history', 'h2', sealedString!, 1)).toBeNull();

    await vault.lock();
    expect(vault.sealForSync('bookmarks', 'bm-1', {}, 1)).toBeNull();
    expect(vault.openForSync('bookmarks', 'bm-1', sealed!, 2)).toBeNull();
    expect(vault.sealStringForSync('history', 'h1', 'x', 1)).toBeNull();
  });

  it('applies merged password rows from sync and detects changes', async () => {
    const { vault, db, bus } = setup();
    await vault.init();
    await vault.initVault(PASSWORD);
    const vek = vault.getVek()!;
    const changed = vi.fn();
    bus.on('vault:changed', changed);
    const callsBefore = changed.mock.calls.length;

    const recordId = 'remote-1';
    const payload = {
      title: 'Remote Site',
      username: 'remote-user',
      password: 'remote-pw',
      url: 'https://remote.example',
      notes: '',
      createdAt: 1000,
      updatedAt: 2000,
    };
    const ciphertext = sealJson(vek, payload, recordAad('passwords', recordId, 'entry', 1));
    vault.applyPasswordSync([
      {
        id: `passwords:${recordId}`,
        collection: 'passwords',
        recordId,
        ciphertext,
        version: 1,
        deleted: false,
        updatedAt: 2000,
        clock: '{"other-device":1}',
      },
    ]);
    expect(vault.entries().map((e) => e.title)).toEqual(['Remote Site']);
    expect((await vault.getEntry(recordId))?.password).toBe('remote-pw');
    expect(changed.mock.calls.length).toBe(callsBefore + 1);

    // Re-applying identical rows does not re-emit.
    vault.applyPasswordSync(vault.getPasswordSyncRows());
    expect(changed.mock.calls.length).toBe(callsBefore + 1);

    // Merged rows are also readable while the vault is locked (ciphertext only).
    await vault.lock();
    const rows = vault.getPasswordSyncRows();
    expect(rows).toHaveLength(1);
    expect(rows[0].recordId).toBe(recordId);
    expect(rows[0].clock.replace(/\s+/g, '')).toBe('{"other-device":1}');
    expect(db.get<{ count: number }>("SELECT COUNT(*) AS count FROM vault_records WHERE collection='passwords'")?.count).toBe(1);
  });

  it('generates passwords via the crypto generator', async () => {
    const { vault } = setup();
    const pw = vault.generate({ length: 24, uppercase: true, lowercase: true, numbers: true, symbols: false, passphrase: false, words: 5, separator: '-' });
    expect(pw).toHaveLength(24);
    const phrase = vault.generate({ length: 0, uppercase: false, lowercase: true, numbers: false, symbols: false, passphrase: true, words: 4, separator: '.' });
    expect(phrase.split('.')).toHaveLength(4);
  });

  it('auto-locks after inactivity and honours setAutoLock', async () => {
    vi.useFakeTimers();
    const { vault, settings } = setup();
    await vault.init();
    // Keep crypto operations on real timers: fake timers would stall hash-wasm's
    // async work. Only the auto-lock timers are tested with fake time.
    await vault.initVault(PASSWORD);
    vi.useFakeTimers();
    expect(settings.get().vaultAutoLockMinutes).toBe(10);

    vault.touchActivity();
    vi.advanceTimersByTime(9 * 60_000);
    expect(vault.status().unlocked).toBe(true);
    vi.advanceTimersByTime(2 * 60_000);
    expect(vault.status().unlocked).toBe(false);
    expect(vault.status().locked).toBe(true);
    await vi.runOnlyPendingTimersAsync();

    // Activity resets the countdown.
    vi.useRealTimers();
    await vault.unlock(PASSWORD);
    vi.useFakeTimers();
    vi.advanceTimersByTime(8 * 60_000);
    vault.touchActivity();
    vi.advanceTimersByTime(8 * 60_000);
    expect(vault.status().unlocked).toBe(true);
    vi.advanceTimersByTime(3 * 60_000);
    expect(vault.status().unlocked).toBe(false);
    await vi.runOnlyPendingTimersAsync();

    // 0 disables auto-lock.
    vi.useRealTimers();
    await vault.unlock(PASSWORD);
    await vault.setAutoLock(0);
    vi.useFakeTimers();
    expect(settings.get().vaultAutoLockMinutes).toBe(0);
    vi.advanceTimersByTime(24 * 60 * 60_000);
    expect(vault.status().unlocked).toBe(true);

    // Non-zero re-arms the timer.
    await vault.setAutoLock(1);
    expect(vault.status().autoLockMinutes).toBe(1);
    vi.advanceTimersByTime(61_000);
    expect(vault.status().unlocked).toBe(false);
    await vi.runOnlyPendingTimersAsync();
  });

  it('copyPassword fails gracefully when Electron clipboard is unavailable', async () => {
    const { vault } = setup();
    await vault.init();
    await vault.initVault(PASSWORD);
    const entry = await vault.addEntry({ title: 'Copy', username: 'u', password: 'p', url: 'https://copy.example' });
    await expect(vault.copyPassword(entry.id)).rejects.toThrow(/clipboard unavailable/i);
    await vault.lock();
    await expect(vault.copyUsername(entry.id)).rejects.toThrow(/vault locked/i);
  });
});
