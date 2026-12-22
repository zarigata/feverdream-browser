import { describe, expect, it, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { EventBus } from '../src/main/events';
import { SettingsServiceImpl } from '../src/main/settings';
import { VaultServiceImpl } from '../src/main/vault';
import type { AppContext } from '../src/main/contracts';
import type { VaultRecord } from '../src/main/db';

const dirs: string[] = [];

function makeCtx(dir: string) {
  const settingsPath = path.join(dir, 'settings.json');
  return {
    ctx: {
      db: new Db(path.join(dir, 'v.db')),
      bus: new EventBus(),
      settings: new SettingsServiceImpl(settingsPath),
      settingsPath,
    } as unknown as AppContext,
    metaPath: path.join(dir, 'vault.meta.json'),
  };
}

async function setupDevice(masterPassword: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-xdev-'));
  dirs.push(dir);
  const { ctx, metaPath } = makeCtx(dir);
  const vault = new VaultServiceImpl(ctx);
  await vault.init();
  await vault.initVault(masterPassword);
  await vault.unlock(masterPassword);
  return { ctx, vault, metaPath };
}

function exportRows(ctx: AppContext): VaultRecord[] {
  return ctx.db.all<VaultRecord>(
    "SELECT id, collection, record_id AS recordId, ciphertext, version, deleted, updated_at AS updatedAt, clock FROM vault_records WHERE collection = 'passwords'",
  );
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

describe('vault cross-device sync delivery (shared vault meta)', () => {
  it('entry from device A decrypts on device B when B carries the same vault meta', async () => {
    const deviceA = await setupDevice('shared-master-password');
    const entry = await deviceA.vault.addEntry({
      title: 'Bank', username: 'alice', password: 's3cr3t-bank-pw', url: 'https://bank.example',
    });
    const rows = exportRows(deviceA.ctx);

    // Device B: fresh profile, but sync delivered A's vault.meta.json
    // (same vaultId + wrapped VEK), so B unwraps the SAME VEK.
    const dirB = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-xdev-'));
    dirs.push(dirB);
    const { ctx: ctxB, metaPath: metaB } = makeCtx(dirB);
    fs.copyFileSync(deviceA.metaPath, metaB);
    const vaultB = new VaultServiceImpl(ctxB);
    await vaultB.init();
    await vaultB.unlock('shared-master-password');
    vaultB.applyPasswordSync(rows);

    const seen = await vaultB.getEntry(entry.id);
    expect(seen).toMatchObject({ title: 'Bank', username: 'alice', password: 's3cr3t-bank-pw' });
    for (const row of exportRows(ctxB)) {
      expect(row.ciphertext.startsWith('FD1.')).toBe(true);
      expect(row.ciphertext).not.toContain('s3cr3t-bank-pw');
    }
  });

  it('entry from device A is unreadable on device B with a different master password', async () => {
    const deviceA = await setupDevice('device-a-password');
    const entry = await deviceA.vault.addEntry({ title: 'Bank', username: 'alice', password: 'topsecret' });
    const rows = exportRows(deviceA.ctx);

    const dirB = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-xdev-'));
    dirs.push(dirB);
    const { ctx: ctxB, metaPath: metaB } = makeCtx(dirB);
    fs.copyFileSync(deviceA.metaPath, metaB);
    const vaultB = new VaultServiceImpl(ctxB);
    await vaultB.init();
    await expect(vaultB.unlock('device-b-password')).rejects.toThrow(/invalid master password/i);
    expect(vaultB.status().unlocked).toBe(false);
    // Sync rows land but the vault never unlocks, so reads throw.
    vaultB.applyPasswordSync(rows);
    expect(exportRows(ctxB)).toHaveLength(1);
    await expect(vaultB.getEntry(entry.id)).rejects.toThrow(/vault locked/i);
  });

  it('deletion propagates: deleted row applied to B hides the entry', async () => {
    const deviceA = await setupDevice('shared-master-password');
    const entry = await deviceA.vault.addEntry({ title: 'Temp', username: 'x', password: 'gone' });
    await deviceA.vault.deleteEntry(entry.id);
    const rows = exportRows(deviceA.ctx);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.deleted).toBeTruthy(); // stored as INTEGER 1 in SQLite

    const dirB = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-xdev-'));
    dirs.push(dirB);
    const { ctx: ctxB, metaPath: metaB } = makeCtx(dirB);
    fs.copyFileSync(deviceA.metaPath, metaB);
    const vaultB = new VaultServiceImpl(ctxB);
    await vaultB.init();
    await vaultB.unlock('shared-master-password');
    vaultB.applyPasswordSync(rows);
    await expect(vaultB.getEntry(entry.id)).resolves.toBeNull();
  });
});
