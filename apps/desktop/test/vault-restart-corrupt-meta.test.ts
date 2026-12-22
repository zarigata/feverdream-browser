import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Db } from '../src/main/db';
import { EventBus } from '../src/main/events';
import { SettingsServiceImpl } from '../src/main/settings';
import { VaultServiceImpl } from '../src/main/vault';
import type { AppContext } from '../src/main/contracts';

const PASSWORD = 'restart-master-password-42';
const dirs: string[] = [];
let db: Db | undefined;

function setup(dir: string) {
  const settingsPath = path.join(dir, 'settings.json');
  const settings = new SettingsServiceImpl(settingsPath);
  db = new Db(path.join(dir, 'vault.db'));
  const bus = new EventBus();
  const ctx = {
    bus, db, settings, settingsPath, windows: {},
    tabs: { list: () => [] }, mods: { list: () => [] },
  } as unknown as AppContext;
  const vault = new VaultServiceImpl(ctx);
  (ctx as unknown as { vault: VaultServiceImpl }).vault = vault;
  return { vault, metaPath: path.join(dir, 'vault.meta.json') };
}

afterEach(() => {
  db?.close();
  db = undefined;
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

describe('vault restart sequence', () => {
  it('init -> add entry -> restart -> locked, wrong unlock fails, correct unlock decrypts', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-vault-rs-'));
    dirs.push(dir);
    const first = setup(dir);
    await first.vault.init();
    await first.vault.initVault(PASSWORD);
    const entry = await first.vault.addEntry({
      title: 'Bank', username: 'alice', password: 's3cr3t', url: 'https://bank.example',
    });
    await first.vault.lock();
    db!.close();

    // Restart: fresh service over the same files (no keychain in Node, so
    // the session cache must not auto-unlock).
    const second = setup(dir);
    await second.vault.init();
    expect(second.vault.status().unlocked).toBe(false);
    await expect(second.vault.unlock('wrong')).rejects.toThrow(/invalid master password/i);
    expect(second.vault.status().unlocked).toBe(false);
    await second.vault.unlock(PASSWORD);
    expect(second.vault.status().unlocked).toBe(true);
    const got = await second.vault.getEntry(entry.id);
    expect(got).toMatchObject({ title: 'Bank', username: 'alice', password: 's3cr3t' });
  });

  it('corrupt vault.meta.json -> uninitialized, unlock throws, init does not crash', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-vault-corrupt-'));
    dirs.push(dir);
    const { vault, metaPath } = setup(dir);
    await vault.init();
    await vault.initVault(PASSWORD);
    await vault.lock();
    db!.close();
    fs.writeFileSync(metaPath, '{corrupt-json', 'utf8');

    const restarted = setup(dir);
    await expect(restarted.vault.init()).resolves.toBeUndefined();
    expect(restarted.vault.status().initialized).toBe(false);
    await expect(restarted.vault.unlock(PASSWORD)).rejects.toThrow(/not initialized/i);
  });

  it('meta missing required fields -> treated as uninitialized', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-vault-meta-'));
    dirs.push(dir);
    const { vault, metaPath } = setup(dir);
    await vault.init();
    await vault.initVault(PASSWORD);
    await vault.lock();
    db!.close();
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    delete meta.authProof;
    fs.writeFileSync(metaPath, JSON.stringify(meta), 'utf8');

    const restarted = setup(dir);
    await restarted.vault.init();
    expect(restarted.vault.status().initialized).toBe(false);
  });

  it('stale session cache file does not auto-unlock (no safeStorage in Node)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-vault-cache-'));
    dirs.push(dir);
    const { vault } = setup(dir);
    await vault.init();
    await vault.initVault(PASSWORD);
    // Plant a bogus session cache next to the meta file.
    fs.writeFileSync(path.join(dir, 'vault.session'), 'not-a-real-cache', 'utf8');
    await vault.lock();
    db!.close();

    const restarted = setup(dir);
    await restarted.vault.init();
    expect(restarted.vault.status().unlocked).toBe(false);
    await restarted.vault.unlock(PASSWORD);
    expect(restarted.vault.status().unlocked).toBe(true);
  });
});
