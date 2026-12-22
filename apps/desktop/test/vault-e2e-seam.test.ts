import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Db } from '../src/main/db';
import { EventBus } from '../src/main/events';
import { SettingsServiceImpl } from '../src/main/settings';
import { VaultServiceImpl } from '../src/main/vault';
import type { AppContext } from '../src/main/contracts';

const PASSWORD = 'e2e-seam-master-password';
const dirs: string[] = [];

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-vault-e2e-'));
  dirs.push(dir);
  const settingsPath = path.join(dir, 'settings.json');
  const settings = new SettingsServiceImpl(settingsPath);
  const db = new Db(path.join(dir, 'vault.db'));
  const bus = new EventBus();
  const ctx = {
    bus, db, settings, settingsPath, windows: {},
    tabs: { list: () => [] }, mods: { list: () => [] },
  } as unknown as AppContext;
  const vault = new VaultServiceImpl(ctx);
  (ctx as unknown as { vault: VaultServiceImpl }).vault = vault;
  return { dir, vault, db, metaPath: path.join(dir, 'vault.meta.json') };
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

describe('vault end-to-end seam: Rust-backed unlock to user-visible entries', () => {
  it('init -> add entries -> lock -> unlock (wrong then right) -> entries intact, ciphertext at rest', async () => {
    const { vault, db, metaPath } = setup();
    await vault.init();
    const { recoveryCode } = await vault.initVault(PASSWORD);
    expect(recoveryCode).toBeTruthy();

    const bank = await vault.addEntry({
      title: 'Bank', username: 'alice', password: 's3cr3t-bank-pw',
      url: 'https://bank.example', notes: 'work account',
    });
    const mail = await vault.addEntry({
      title: 'Mail', username: 'alice@example.com', password: 'mail-pw-2',
      url: 'https://mail.example',
    });

    // Encryption at rest: no plaintext PII in DB or meta file.
    const rows = db.all<{ ciphertext: string }>('SELECT ciphertext FROM vault_records');
    expect(rows.length).toBe(2);
    for (const row of rows) {
      expect(row.ciphertext.startsWith('FD1.')).toBe(true);
      expect(row.ciphertext).not.toContain('s3cr3t-bank-pw');
      expect(row.ciphertext).not.toContain('alice');
    }
    expect(fs.readFileSync(metaPath, 'utf8')).not.toContain('s3cr3t-bank-pw');

    // Lock, wrong password, then correct — entries must survive.
    await vault.lock();
    expect(vault.status().unlocked).toBe(false);
    await expect(vault.unlock('wrong-password')).rejects.toThrow(/invalid master password/i);
    await vault.unlock(PASSWORD);

    const got = await vault.getEntry(bank.id);
    expect(got).toMatchObject({
      title: 'Bank', username: 'alice', password: 's3cr3t-bank-pw',
      url: 'https://bank.example', notes: 'work account',
    });
    expect((await vault.getEntry(mail.id))?.password).toBe('mail-pw-2');
    expect(vault.entries().map((e) => e.id).sort()).toEqual([bank.id, mail.id].sort());

    // Change password keeps data readable under the new password.
    await vault.changePassword(PASSWORD, 'new-master-password-2');
    await vault.lock();
    await vault.unlock('new-master-password-2');
    expect((await vault.getEntry(bank.id))?.password).toBe('s3cr3t-bank-pw');
  });
});
