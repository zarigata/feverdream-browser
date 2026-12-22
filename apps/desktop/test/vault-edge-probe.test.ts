import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Db } from '../src/main/db';
import { EventBus } from '../src/main/events';
import { SettingsServiceImpl } from '../src/main/settings';
import { VaultServiceImpl } from '../src/main/vault';
import type { AppContext } from '../src/main/contracts';

const PASSWORD = 'correct-horse-battery-staple';
const dirs: string[] = [];

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-vault-edge-'));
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
  return { dir, vault, metaPath: path.join(dir, 'vault.meta.json') };
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

describe('vault edge probe: bad / missing / tampered input', () => {
  it('empty password init is rejected and leaves no meta', async () => {
    const { vault, metaPath } = setup();
    await vault.init();
    await expect(vault.initVault('')).rejects.toThrow();
    expect(fs.existsSync(metaPath)).toBe(false);
    expect(vault.status().initialized).toBe(false);
  });

  it('unlock on uninitialized vault rejects cleanly', async () => {
    const { vault } = setup();
    await vault.init();
    await expect(vault.unlock(PASSWORD)).rejects.toThrow(/not initialized/i);
  });

  it('wrong password leaves vault locked and stored entries intact', async () => {
    const { vault } = setup();
    await vault.init();
    await vault.initVault(PASSWORD);
    const entry = await vault.addEntry({ title: 'Example', username: 'u', password: 'pw', url: 'https://example.com' });
    await vault.lock();
    await expect(vault.unlock('wrong-password')).rejects.toThrow(/invalid master password/i);
    expect(vault.status().unlocked).toBe(false);
    await vault.unlock(PASSWORD);
    expect((await vault.getEntry(entry.id))?.password).toBe('pw');
  });

  it('tampered meta ciphertext rejects unlock, meta file unchanged', async () => {
    const { dir, vault, metaPath } = setup();
    await vault.init();
    await vault.initVault(PASSWORD);
    await vault.lock();
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    meta.wrappedVek.ct = 'AAAAAAAAAAAAAAAA';
    fs.writeFileSync(metaPath, JSON.stringify(meta));
    // Fresh instance forces loadMeta() from disk (no cached meta).
    const fresh = new VaultServiceImpl({
      bus: new EventBus(), db: new Db(path.join(dir, 'vault.db')),
      settings: new SettingsServiceImpl(path.join(dir, 'settings.json')),
      settingsPath: path.join(dir, 'settings.json'), windows: {},
      tabs: { list: () => [] }, mods: { list: () => [] },
    } as unknown as AppContext);
    await fresh.init();
    await expect(fresh.unlock(PASSWORD)).rejects.toThrow(/invalid master password/i);
    expect(fresh.status().unlocked).toBe(false);
    // Tamper detection must not rewrite the meta file.
    expect(fs.readFileSync(metaPath, 'utf8')).toBe(JSON.stringify(meta));
  });

  it('truncated meta file rejects init cleanly without crash', async () => {
    const { vault, metaPath } = setup();
    await vault.init();
    await vault.initVault(PASSWORD);
    fs.writeFileSync(metaPath, '{"wrappedVek": {"ct": "trunc');
    const fresh = new VaultServiceImpl({
      bus: new EventBus(), db: new Db(path.join(path.dirname(metaPath), 'vault2.db')),
      settings: new SettingsServiceImpl(path.join(path.dirname(metaPath), 's2.json')),
      settingsPath: path.join(path.dirname(metaPath), 's2.json'), windows: {},
      tabs: { list: () => [] }, mods: { list: () => [] },
    } as unknown as AppContext);
    await expect(fresh.init()).resolves.not.toThrow();
    expect(fresh.status().initialized).toBe(false);
  });
});
