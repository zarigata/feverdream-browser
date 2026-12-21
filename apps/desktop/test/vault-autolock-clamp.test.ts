import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { EventBus } from '../src/main/events';
import { SettingsServiceImpl } from '../src/main/settings';
import { VaultServiceImpl } from '../src/main/vault';
import type { AppContext } from '../src/main/contracts';

describe('Vault.setAutoLock clamping', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  async function unlocked() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-autolock-'));
    const settings = new SettingsServiceImpl(path.join(dir, 'settings.json'));
    const ctx = { db: new Db(path.join(dir, 'v.db')), bus: new EventBus(), settings, settingsPath: path.join(dir, 'settings.json') } as unknown as AppContext;
    const vault = new VaultServiceImpl(ctx);
    await vault.init();
    await vault.initVault('correct-horse-battery');
    await vault.unlock('correct-horse-battery');
    return { vault, settings };
  }
  it('negative, NaN, fractional values clamp to safe settings', async () => {
    const { vault, settings } = await unlocked();
    await vault.setAutoLock(-5);
    expect(settings.get().vaultAutoLockMinutes).toBe(0);
    await vault.setAutoLock(NaN);
    expect(settings.get().vaultAutoLockMinutes).toBe(0);
    await vault.setAutoLock(2.9);
    expect(settings.get().vaultAutoLockMinutes).toBe(2);
  });
  it('1 minute locks at 60s, not at 59s', async () => {
    const { vault } = await unlocked();
    await vault.setAutoLock(1);
    expect((await vault.status()).locked).toBe(false);
    await vi.advanceTimersByTimeAsync(59_000);
    expect((await vault.status()).locked).toBe(false);
    await vi.advanceTimersByTimeAsync(1_000);
    expect((await vault.status()).locked).toBe(true);
  });
});
