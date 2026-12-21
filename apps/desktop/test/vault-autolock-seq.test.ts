import { describe, expect, it, vi, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { EventBus } from '../src/main/events';
import { SettingsServiceImpl } from '../src/main/settings';
import { VaultServiceImpl } from '../src/main/vault';
import type { AppContext } from '../src/main/contracts';

afterEach(() => vi.useRealTimers());

async function makeUnlockedVault(minutes: number) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-vaultal-'));
  const settingsPath = path.join(dir, 'settings.json');
  const settings = new SettingsServiceImpl(settingsPath);
  settings.set({ vaultAutoLockMinutes: minutes });
  const ctx = { db: new Db(path.join(dir, 'v.db')), bus: new EventBus(), settings, settingsPath } as unknown as AppContext;
  const vault = new VaultServiceImpl(ctx);
  await vault.init();
  await vault.initVault('correct-horse-battery');
  await vault.unlock('correct-horse-battery');
  return { ctx, vault, settings };
}

describe('Vault auto-lock boundaries', () => {
  it('setAutoLock clamps negative and NaN to 0 (disabled)', async () => {
    const { vault, settings } = await makeUnlockedVault(5);
    await vault.setAutoLock(-3);
    expect(settings.get().vaultAutoLockMinutes).toBe(0);
    await vault.setAutoLock(Number.NaN);
    expect(settings.get().vaultAutoLockMinutes).toBe(0);
    await vault.setAutoLock(2.9);
    expect(settings.get().vaultAutoLockMinutes).toBe(2);
  });
  it('touchActivity while locked does not arm a timer (status stays locked)', async () => {
    const { vault } = await makeUnlockedVault(1);
    await vault.lock();
    expect((await vault.status()).locked).toBe(true);
    vi.useFakeTimers();
    vault.touchActivity();
    await vi.advanceTimersByTimeAsync(120_000);
    expect((await vault.status()).locked).toBe(true);
  });
});
