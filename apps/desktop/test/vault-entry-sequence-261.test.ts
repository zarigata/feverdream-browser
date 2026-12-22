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
  return new VaultServiceImpl({ settings, db, bus: { emit: () => {} }, settingsPath: path.join(dir, 'settings.json') } as any, path.join(dir, 'vault.meta.json'));
};
const setup = () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-vault261-'));
  db = new Db(path.join(dir, 't.db'));
  db.run('CREATE TABLE IF NOT EXISTS vault_records (id TEXT PRIMARY KEY, collection TEXT, record_id TEXT, ciphertext TEXT, version INTEGER, deleted INTEGER, updated_at INTEGER, clock TEXT)');
  db.run('CREATE TABLE IF NOT EXISTS sync_meta (key TEXT PRIMARY KEY, value TEXT)');
};
beforeEach(setup);
afterEach(() => db.close());

const SPECS = [
  { title: 'Gamma', username: 'g', password: 'p1' },
  { title: 'Alpha', username: 'a', password: 'p2' },
  { title: 'Delta', username: 'd', password: 'p3' },
  { title: 'Beta', username: 'b', password: 'p4' },
  { title: 'Epsilon', username: 'e', password: 'p5' },
];

describe('VaultService entry sequence 261', () => {
  it('forward vs reverse adds: same sorted titles, all version 1', async () => {
    const svc = mk();
    await svc.initVault('master-password-1');
    for (const s of SPECS) await svc.addEntry(s);
    const forward = svc.entries().map((e) => e.title);
    expect(forward).toEqual(['Alpha', 'Beta', 'Delta', 'Epsilon', 'Gamma']);
    expect(svc.entries().every((e) => e.version === 1)).toBe(true);
    expect(svc.entries().every((e) => e.hasPassword)).toBe(true);
    teardownReinit();
    const svc2 = mk();
    await svc2.initVault('master-password-1');
    for (const s of [...SPECS].reverse()) await svc2.addEntry(s);
    expect(svc2.entries().map((e) => e.title)).toEqual(forward);
  });

  it('update bumps version by 1; delete hides entry; double delete no-op', async () => {
    const svc = mk();
    await svc.initVault('master-password-1');
    const e = await svc.addEntry({ title: 'One', username: 'u', password: 'p' });
    const updated = await svc.updateEntry(e.id, { password: 'p2' });
    expect(updated.version).toBe(2);
    expect(updated.password).toBe('p2');
    await svc.deleteEntry(e.id);
    expect(svc.entries()).toHaveLength(0);
    await expect(svc.deleteEntry(e.id)).resolves.toBeUndefined();
    await expect(svc.updateEntry(e.id, { password: 'x' })).rejects.toThrow('Entry not found');
  });

  it('wrong password unlock rejected; correct password restores after lock', async () => {
    const svc = mk();
    await svc.initVault('correct-password');
    await svc.lock();
    await expect(svc.unlock('wrong-password')).rejects.toThrow('Invalid master password');
    expect(svc.status().locked).toBe(true);
    await expect(svc.unlock('correct-password')).resolves.toMatchObject({ locked: false });
  });
});

function teardownReinit() { db.close(); setup(); }
