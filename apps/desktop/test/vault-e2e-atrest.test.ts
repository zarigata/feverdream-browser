import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { EventBus } from '../src/main/events';
import { SettingsServiceImpl } from '../src/main/settings';
import { VaultServiceImpl } from '../src/main/vault';
import type { AppContext } from '../src/main/contracts';

describe('Vault end-to-end at rest', () => {
  it('passwords are ciphertext in the DB and wrong password is rejected', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-vaultatrest-'));
    const db = new Db(path.join(dir, 'v.db'));
    const ctx = { db, bus: new EventBus(), settings: new SettingsServiceImpl(path.join(dir, 'settings.json')), settingsPath: path.join(dir, 'settings.json') } as unknown as AppContext;
    const vault = new VaultServiceImpl(ctx);
    await vault.init();
    await vault.initVault('correct-horse-battery');
    const entry = await vault.addEntry({ title: 'Bank', username: 'me@example.com', password: 'S3cret!Pass' });
    const row = db.get<{ ciphertext: string }>('SELECT ciphertext FROM vault_records WHERE id = ?', `passwords:${entry.id}`);
    expect(row).toBeTruthy();
    expect(row!.ciphertext).not.toContain('S3cret!Pass');
    expect(row!.ciphertext).not.toContain('me@example.com');
    await vault.lock();
    await expect(vault.unlock('wrong-password')).rejects.toThrow('Invalid master password');
    expect((await vault.status()).locked).toBe(true);
    await vault.unlock('correct-horse-battery');
    expect((await vault.getEntry(entry.id))?.password).toBe('S3cret!Pass');
    db.close();
  });
  it('unlock on uninitialized vault throws', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-vaultuninit-'));
    const db = new Db(path.join(dir, 'v.db'));
    const ctx = { db, bus: new EventBus(), settings: new SettingsServiceImpl(path.join(dir, 'settings.json')), settingsPath: path.join(dir, 'settings.json') } as unknown as AppContext;
    const vault = new VaultServiceImpl(ctx);
    await vault.init();
    await expect(vault.unlock('anything')).rejects.toThrow('Vault is not initialized');
    await expect(vault.unlock('')).rejects.toThrow();
    db.close();
  });
});
