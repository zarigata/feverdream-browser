import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { VaultServiceImpl } from '../src/main/vault';
import { SettingsServiceImpl } from '../src/main/settings';

let dir: string; let db: Db;
const mk = () => {
  const settings = new SettingsServiceImpl(path.join(dir, 'settings.json'));
  const ctx: any = { settings, db, bus: { emit: () => {} }, settingsPath: path.join(dir, 'settings.json') };
  return new VaultServiceImpl(ctx, path.join(dir, 'vault.meta.json'));
};

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-vault251-'));
  db = new Db(path.join(dir, 't.db'));
  db.run('CREATE TABLE IF NOT EXISTS vault_records (id TEXT PRIMARY KEY, collection TEXT, record_id TEXT, ciphertext TEXT, version INTEGER, deleted INTEGER, updated_at INTEGER, clock TEXT)');
  db.run('CREATE TABLE IF NOT EXISTS sync_meta (key TEXT PRIMARY KEY, value TEXT)');
});
afterEach(() => db.close());

const oracleAutoLock = (v: number) => (Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);

describe('VaultServiceImpl.setAutoLock oracle 251', () => {
  it('matches oracle over -2..65 incl fractions and non-finite', async () => {
    const svc = mk();
    for (const v of [-2, -1, -0.5, 0, 0.9, 1, 1.9, 2, 30, 65.7, 1440.9]) {
      await svc.setAutoLock(v);
      expect(svc.status().autoLockMinutes, `v=${v}`).toBe(oracleAutoLock(v));
    }
    await svc.setAutoLock(NaN);
    expect(svc.status().autoLockMinutes).toBe(0);
    await svc.setAutoLock(Infinity);
    expect(svc.status().autoLockMinutes).toBe(0);
    await svc.setAutoLock(-Infinity);
    expect(svc.status().autoLockMinutes).toBe(0);
  });

  it('0 disables auto-lock (no timer crash), 1 is minimum positive', async () => {
    const svc = mk();
    await svc.setAutoLock(0);
    svc.touchActivity();
    expect(svc.status().autoLockMinutes).toBe(0);
    await svc.setAutoLock(1);
    expect(svc.status().autoLockMinutes).toBe(1);
  });

  it('locked vault: addEntry/getEntry throw; entries empty; status uninitialized', async () => {
    const svc = mk();
    await svc.init();
    expect(svc.status().initialized).toBe(false);
    expect(svc.status().locked).toBe(true);
    expect(svc.entries()).toEqual([]);
    await expect(svc.addEntry({ title: 'X', username: 'u', password: 'p' })).rejects.toThrow('vault locked');
    await expect(svc.getEntry('nope')).rejects.toThrow('vault locked');
  });
});
