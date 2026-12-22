import { describe, expect, it, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { EventBus } from '../src/main/events';
import { SettingsServiceImpl } from '../src/main/settings';
import { VaultServiceImpl } from '../src/main/vault';
import type { AppContext } from '../src/main/contracts';

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

async function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-meta-ts-'));
  dirs.push(dir);
  const settingsPath = path.join(dir, 'settings.json');
  const ctx = {
    db: new Db(path.join(dir, 'v.db')),
    bus: new EventBus(),
    settings: new SettingsServiceImpl(settingsPath),
    settingsPath,
  } as unknown as AppContext;
  const vault = new VaultServiceImpl(ctx);
  await vault.init();
  await vault.initVault('master-password-123');
  await vault.unlock('master-password-123');
  return { ctx, vault, metaPath: path.join(dir, 'vault.meta.json') };
}

describe('vault meta timestamp normalization', () => {
  it('non-numeric updatedAt/createdAt normalize to a fresh timestamp on load', async () => {
    const { ctx, metaPath } = await setup();
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    meta.updatedAt = 'garbage';
    meta.createdAt = null;
    fs.writeFileSync(metaPath, JSON.stringify(meta));
    // Fresh service re-reads the file via loadMeta (status() calls it).
    const vault2 = new VaultServiceImpl(ctx);
    await vault2.init();
    expect(vault2.status().initialized).toBe(true);
    // The normalized timestamp is not persisted back by a mere read.
    expect(JSON.parse(fs.readFileSync(metaPath, 'utf8')).updatedAt).toBe('garbage');
  });

  it('missing schema/wrappedVek/authProof makes the meta invalid (uninitialized)', async () => {
    const { ctx, metaPath } = await setup();
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    delete meta.wrappedVek;
    fs.writeFileSync(metaPath, JSON.stringify(meta));
    const vault2 = new VaultServiceImpl(ctx);
    await vault2.init();
    expect(vault2.status().initialized).toBe(false);
  });

  it('corrupt meta JSON falls back to uninitialized, not a throw', async () => {
    const { ctx, metaPath } = await setup();
    fs.writeFileSync(metaPath, '{not json');
    const vault2 = new VaultServiceImpl(ctx);
    await expect(vault2.init()).resolves.toBeUndefined();
    expect(vault2.status().initialized).toBe(false);
  });
});
