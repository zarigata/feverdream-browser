import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { EventBus } from '../src/main/events';
import { SettingsServiceImpl } from '../src/main/settings';
import { VaultServiceImpl } from '../src/main/vault';
import type { AppContext } from '../src/main/contracts';

async function unlocked() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-vaultbad-'));
  const ctx = { db: new Db(path.join(dir, 'v.db')), bus: new EventBus(), settings: new SettingsServiceImpl(path.join(dir, 'settings.json')), settingsPath: path.join(dir, 'settings.json') } as unknown as AppContext;
  const vault = new VaultServiceImpl(ctx);
  await vault.init();
  await vault.initVault('correct-horse-battery');
  await vault.unlock('correct-horse-battery');
  return { vault, db: ctx.db };
}

describe('Vault bad/empty entry inputs', () => {
  it('empty fields are stored as empty strings, not rejected', async () => {
    const { vault, db } = await unlocked();
    const entry = await vault.addEntry({ title: '', username: '', password: '' });
    expect(entry.title).toBe('');
    expect(await vault.getEntry(entry.id)).toMatchObject({ title: '', username: '', password: '' });
    db.close();
  });
  it('missing id lookups return null / throw Entry not found without mutating data', async () => {
    const { vault, db } = await unlocked();
    const good = await vault.addEntry({ title: 'Good', username: 'u', password: 'p' });
    expect(await vault.getEntry('missing')).toBeNull();
    await expect(vault.updateEntry('missing', { title: 'X' })).rejects.toThrow('Entry not found');
    await vault.deleteEntry('missing'); // safe no-op
    expect((await vault.getEntry(good.id))?.password).toBe('p');
    db.close();
  });
  it('delete then get returns null and update throws', async () => {
    const { vault, db } = await unlocked();
    const entry = await vault.addEntry({ title: 'Gone', username: 'u', password: 'p' });
    await vault.deleteEntry(entry.id);
    expect(await vault.getEntry(entry.id)).toBeNull();
    await expect(vault.updateEntry(entry.id, { title: 'X' })).rejects.toThrow('Entry not found');
    db.close();
  });
});
