import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { VaultServiceImpl } from '../src/main/vault';
import type { AppContext } from '../src/main/contracts';

const dirs: string[] = [];
const dbs: Db[] = [];
function openVault(dir: string) {
  const db = new Db(path.join(dir, 'test.db'));
  dbs.push(db);
  const ctx = {
    settingsPath: path.join(dir, 'settings.json'),
    settings: { get: () => ({ vaultAutoLockMinutes: 0 }) },
    bus: { emit() {}, on() {} },
    db,
  } as unknown as AppContext;
  return new VaultServiceImpl(ctx, path.join(dir, 'vault.meta.json') as never);
}

afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

describe('VaultServiceImpl meta corrupt / restart sequence', () => {
  it('missing meta: uninitialized, locked, unlock throws', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-vault-'));
    dirs.push(dir);
    const svc = openVault(dir);
    const status = svc.status();
    expect(status.initialized).toBe(false);
    expect(status.locked).toBe(true);
    await expect(svc.unlock('whatever')).rejects.toThrow(/not initialized/);
  });

  it('garbage, non-object, and structurally invalid meta all read as uninitialized', async () => {
    const bads: Array<[string, string]> = [
      ['garbage-json', '{not json'],
      ['array', '[1,2]'],
      ['wrong-schema', JSON.stringify({ schema: 2, vaultId: 'v', wrappedVek: { ct: 'x', kdf: { salt: 's' } }, authProof: 'p' })],
      ['missing-proof', JSON.stringify({ schema: 1, vaultId: 'v', wrappedVek: { ct: 'x', kdf: { salt: 's' } } })],
      ['missing-salt', JSON.stringify({ schema: 1, vaultId: 'v', wrappedVek: { ct: 'x' }, authProof: 'p' })],
    ];
    for (const [name, content] of bads) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), `fd-vault-${name}-`));
      dirs.push(dir);
      fs.writeFileSync(path.join(dir, 'vault.meta.json'), content, 'utf8');
      const svc = openVault(dir);
      expect(svc.status().initialized, name).toBe(false);
      await expect(svc.unlock('whatever'), name).rejects.toThrow(/not initialized/);
    }
  });

  it('master password length: 7 rejected, 8 accepted; second init throws', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-vault-len-'));
    dirs.push(dir);
    const svc = openVault(dir);
    await expect(svc.initVault('1234567')).rejects.toThrow(/at least 8/); // 7 chars
    await expect(svc.initVault('')).rejects.toThrow(/at least 8/);
    expect(svc.status().initialized).toBe(false);
    const { recoveryCode } = await svc.initVault('12345678'); // exactly 8
    expect(recoveryCode).toBeTruthy();
    expect(svc.status().initialized).toBe(true);
    await expect(svc.initVault('12345678')).rejects.toThrow(/already initialized/);
  });

  it('initialize then restart: initialized and locked; wrong password fails; lock() re-locks', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-vault-ok-'));
    dirs.push(dir);
    const svc = openVault(dir);
    await svc.initVault('correct horse battery staple');
    expect(svc.status().initialized).toBe(true);
    expect(svc.status().unlocked).toBe(true);

    svc.lock();
    expect(svc.status().locked).toBe(true);
    await expect(svc.unlock('wrong password')).rejects.toThrow();

    const restarted = openVault(dir);
    expect(restarted.status().initialized).toBe(true);
    expect(restarted.status().locked).toBe(true);
    await restarted.unlock('correct horse battery staple');
    expect(restarted.status().unlocked).toBe(true);
    expect(restarted.status().hasRecovery).toBe(true);
  });
});
