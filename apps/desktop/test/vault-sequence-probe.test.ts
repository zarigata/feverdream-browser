import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Db } from '../src/main/db';
import { EventBus } from '../src/main/events';
import { SettingsServiceImpl } from '../src/main/settings';
import { VaultServiceImpl } from '../src/main/vault';
import type { AppContext } from '../src/main/contracts';

const PASSWORD = 'sequence-probe-password';
const NEW_PASSWORD = 'sequence-new-password';
const dirs: string[] = [];

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-vault-seq-'));
  dirs.push(dir);
  const settingsPath = path.join(dir, 'settings.json');
  const settings = new SettingsServiceImpl(settingsPath);
  const db = new Db(path.join(dir, 'vault.db'));
  const bus = new EventBus();
  const ctx = {
    bus, db, settings, settingsPath, windows: {},
    tabs: { list: () => [] }, mods: { list: () => [] },
  } as unknown as AppContext;
  const vault = new VaultServiceImpl(ctx);
  (ctx as unknown as { vault: VaultServiceImpl }).vault = vault;
  return { dir, vault };
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

describe('vault lifecycle sequences: repeated / out-of-order events', () => {
  it('double init, wrong-then-right recovery, lock-unlock cycles keep data intact', async () => {
    const { vault } = setup();
    await vault.init();

    // Repeated init: second attempt must fail without touching state.
    const { recoveryCode } = await vault.initVault(PASSWORD);
    await expect(vault.initVault(PASSWORD)).rejects.toThrow(/already initialized/i);
    expect(vault.status()).toMatchObject({ initialized: true, unlocked: true });

    const entry = await vault.addEntry({
      title: 'SeqBank', username: 'seq', password: 'seq-pw', url: 'https://seq.example',
    });

    // Out-of-order: recovery with a wrong (but well-formed) code first.
    const { code: otherCode } = await (await import('@feverdream/crypto')).generateRecoveryCode();
    await expect(vault.recover(otherCode, NEW_PASSWORD)).rejects.toThrow();
    expect(vault.status().unlocked).toBe(true);
    expect((await vault.getEntry(entry.id))?.password).toBe('seq-pw');

    // Wrong password unlock attempt while unlocked must not lock.
    await vault.lock();
    await expect(vault.unlock('wrong-password')).rejects.toThrow(/invalid master password/i);
    expect(vault.status().unlocked).toBe(false);

    // Retry with correct password, then double unlock.
    await vault.unlock(PASSWORD);
    await vault.unlock(PASSWORD);
    expect(vault.status().unlocked).toBe(true);

    // Real recovery: sets new password, drops the recovery slot.
    await vault.recover(recoveryCode, NEW_PASSWORD);
    expect(vault.status().unlocked).toBe(true);
    await vault.lock();
    await expect(vault.unlock(PASSWORD)).rejects.toThrow(/invalid master password/i);
    await vault.unlock(NEW_PASSWORD);
    expect((await vault.getEntry(entry.id))?.password).toBe('seq-pw');

    // Recovery slot consumed: second recovery with the same code must fail.
    await expect(vault.recover(recoveryCode, 'third-password')).rejects.toThrow();
    expect(vault.status().unlocked).toBe(true);
  });
});
