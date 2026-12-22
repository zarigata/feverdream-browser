import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { generateRecoveryCode } from '@feverdream/crypto';
import { Db } from '../src/main/db';
import { EventBus } from '../src/main/events';
import { SettingsServiceImpl } from '../src/main/settings';
import { VaultServiceImpl } from '../src/main/vault';
import type { AppContext } from '../src/main/contracts';

const PASSWORD = 'recover-edge-password';
const dirs: string[] = [];

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-vault-recover-edge-'));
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

describe('vault.recover edge inputs: empty / bad / truncated', () => {
  it('rejects bad recovery inputs and keeps stored entries intact', async () => {
    const { vault } = setup();
    await vault.init();
    const { recoveryCode } = await vault.initVault(PASSWORD);
    const entry = await vault.addEntry({
      title: 'RecoverBank', username: 'rec', password: 'rec-pw', url: 'https://rec.example',
    });
    await vault.lock();

    const clean = recoveryCode.replace(/-/g, '');
    const badInputs: Array<[string, string]> = [
      ['empty', ''],
      ['whitespace', '   '],
      ['truncated 55', clean.slice(0, 55)],
      ['overlong 57', clean + '0'],
      ['wrong format', 'not-a-recovery-code'],
      ['checksum flip', clean.slice(0, 52) + (clean[52] === '0' ? '1' : '0') + clean.slice(53)],
      ['new password too short', recoveryCode], // handled separately below
    ];
    for (const [label, input] of badInputs.slice(0, 6)) {
      await expect(vault.recover(input, 'new-password-123'), label).rejects.toThrow();
      expect(vault.status().unlocked, label).toBe(false);
    }

    // Valid code but too-short new password: rejects, old password still works.
    await expect(vault.recover(recoveryCode, 'short')).rejects.toThrow();
    await vault.unlock(PASSWORD);
    expect((await vault.getEntry(entry.id))?.password).toBe('rec-pw');

    // Correct recovery still succeeds after all the bad attempts.
    await vault.lock();
    await vault.recover(recoveryCode, 'new-password-123');
    await vault.lock();
    await vault.unlock('new-password-123');
    expect((await vault.getEntry(entry.id))?.password).toBe('rec-pw');
  });
});
