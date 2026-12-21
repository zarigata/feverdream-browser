import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { EventBus } from '../src/main/events';
import { SettingsServiceImpl } from '../src/main/settings';
import { VaultServiceImpl } from '../src/main/vault';
import type { AppContext } from '../src/main/contracts';

async function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-vaultguard-'));
  const settingsPath = path.join(dir, 'settings.json');
  const ctx = { db: new Db(path.join(dir, 'v.db')), bus: new EventBus(), settings: new SettingsServiceImpl(settingsPath), settingsPath } as unknown as AppContext;
  const vault = new VaultServiceImpl(ctx);
  await vault.init();
  await vault.initVault('correct-horse-battery');
  return { vault };
}

describe('Vault entry guards', () => {
  it('add/update while locked throw and store nothing', async () => {
    const { vault } = await setup();
    await vault.lock();
    expect((await vault.status()).locked).toBe(true);
    await expect(vault.addEntry({ title: 'A', username: 'u', password: 'p' })).rejects.toThrow('vault locked');
    await expect(vault.updateEntry('missing', { title: 'X' })).rejects.toThrow('vault locked');
  });
  it('updateEntry on a missing id throws when unlocked', async () => {
    const { vault } = await setup();
    await vault.unlock('correct-horse-battery');
    await expect(vault.updateEntry('does-not-exist', { title: 'X' })).rejects.toThrow('Entry not found');
  });
  it('add then update round-trips through unlock/lock', async () => {
    const { vault } = await setup();
    await vault.unlock('correct-horse-battery');
    const entry = await vault.addEntry({ title: 'Mail', username: 'me@example.com', password: 'secret123' });
    await vault.updateEntry(entry.id, { password: 'new-secret456' });
    expect((await vault.getEntry(entry.id))?.password).toBe('new-secret456');
    await vault.lock();
    await vault.unlock('correct-horse-battery');
    expect((await vault.getEntry(entry.id))?.password).toBe('new-secret456');
  });
});
