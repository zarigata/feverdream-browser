import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Db } from '../src/main/db';
import { EventBus } from '../src/main/events';
import { SettingsServiceImpl } from '../src/main/settings';
import { VaultServiceImpl } from '../src/main/vault';
import type { AppContext } from '../src/main/contracts';

const PASSWORD = 'recovery-e2e-master-password';
const dirs: string[] = [];

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-vault-rec-'));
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
  return { dir, vault };
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

describe('vault recovery end-to-end: forgotten password via recovery code', () => {
  it('wrong recovery code rejects and vault stays locked with data intact', async () => {
    const { vault } = setup();
    await vault.init();
    const { recoveryCode } = await vault.initVault(PASSWORD);
    const entry = await vault.addEntry({
      title: 'Bank', username: 'alice', password: 's3cr3t-bank-pw', url: 'https://bank.example',
    });
    await vault.lock();
    await expect(vault.recover('AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA', 'brand-new-password-9')).rejects.toThrow();
    expect(vault.status().unlocked).toBe(false);
    await vault.unlock(PASSWORD);
    expect((await vault.getEntry(entry.id))?.password).toBe('s3cr3t-bank-pw');
    expect(recoveryCode).toBeTruthy();
  });

  it('correct recovery code resets password and entries stay readable', async () => {
    const { vault } = setup();
    await vault.init();
    const { recoveryCode } = await vault.initVault(PASSWORD);
    const entry = await vault.addEntry({
      title: 'Mail', username: 'alice@example.com', password: 'mail-pw-2', url: 'https://mail.example',
    });
    await vault.lock();
    await vault.recover(recoveryCode, 'brand-new-password-9');
    expect(vault.status().unlocked).toBe(true);
    expect((await vault.getEntry(entry.id))?.password).toBe('mail-pw-2');
    // Old password no longer works; new password does.
    await vault.lock();
    await expect(vault.unlock(PASSWORD)).rejects.toThrow(/invalid master password/i);
    await vault.unlock('brand-new-password-9');
    expect((await vault.getEntry(entry.id))?.password).toBe('mail-pw-2');
  });

  it('recover on uninitialized vault rejects cleanly', async () => {
    const { vault } = setup();
    await vault.init();
    await expect(vault.recover('AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA', 'brand-new-password-9')).rejects.toThrow(/not initialized/i);
  });
});
