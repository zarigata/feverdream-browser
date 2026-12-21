import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { EventBus } from '../src/main/events';
import { SettingsServiceImpl } from '../src/main/settings';
import { VaultServiceImpl } from '../src/main/vault';
import type { AppContext } from '../src/main/contracts';
import type { VaultRecord } from '../src/main/db';

async function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-vaultsync-'));
  const settingsPath = path.join(dir, 'settings.json');
  const ctx = { db: new Db(path.join(dir, 'v.db')), bus: new EventBus(), settings: new SettingsServiceImpl(settingsPath), settingsPath } as unknown as AppContext;
  const vault = new VaultServiceImpl(ctx);
  await vault.init();
  await vault.initVault('correct-horse-battery');
  await vault.unlock('correct-horse-battery');
  return { ctx, vault };
}

describe('VaultServiceImpl.applyPasswordSync', () => {
  it('re-applying the same batch is idempotent (no duplicates, no throw)', async () => {
    const { ctx, vault } = await setup();
    const entry = await vault.addEntry({ title: 'Mail', username: 'me@example.com', password: 'secret123' });
    const rows = ctx.db.all<VaultRecord>("SELECT id, collection, record_id AS recordId, ciphertext, version, deleted, updated_at AS updatedAt, clock FROM vault_records WHERE collection = 'passwords'");
    expect(rows).toHaveLength(1);
    void entry;
    expect(() => vault.applyPasswordSync(rows)).not.toThrow();
    expect(() => vault.applyPasswordSync(rows)).not.toThrow();
    expect(ctx.db.all<{ n: number }>("SELECT COUNT(*) AS n FROM vault_records")[0].n).toBe(1);
  });
  it('applying a changed row updates what the user sees via getEntry', async () => {
    const { ctx, vault } = await setup();
    const entry = await vault.addEntry({ title: 'Mail', username: 'me@example.com', password: 'secret123' });
    await vault.updateEntry(entry.id, { password: 'rotated456' });
    const rows = ctx.db.all<VaultRecord>("SELECT id, collection, record_id AS recordId, ciphertext, version, deleted, updated_at AS updatedAt, clock FROM vault_records WHERE collection = 'passwords'");
    expect(rows).toHaveLength(1);
    // Simulate a fresh device applying the synced state.
    vault.applyPasswordSync(rows);
    expect((await vault.getEntry(entry.id))?.password).toBe('rotated456');
  });
  it('non-passwords rows are skipped', async () => {
    const { ctx, vault } = await setup();
    vault.applyPasswordSync([{ id: 'x', collection: 'bookmarks', recordId: 'b1', ciphertext: 'zzz', version: 1, deleted: false, updatedAt: 1, clock: '{}' } as VaultRecord]);
    expect(ctx.db.all<{ n: number }>("SELECT COUNT(*) AS n FROM vault_records")[0].n).toBe(0);
  });
});
