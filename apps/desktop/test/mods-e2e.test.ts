import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import AdmZip from 'adm-zip';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { EventBus } from '../src/main/events';
import { SettingsServiceImpl } from '../src/main/settings';
import { ModsService } from '../src/main/mods';
import type { AppContext } from '../src/main/contracts';

const ASSETS_DIR = path.resolve(__dirname, '..', 'assets');
let tmp = '';
let modsDir = '';
let db: Db;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-modse2e-'));
  modsDir = path.join(tmp, 'mods');
});
afterEach(() => { db?.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

describe('ModsService end-to-end', () => {
  it('install → activate → readAsset serves extracted file; activeModId persists', async () => {
    db = new Db(path.join(tmp, 'mods.db'));
    const settings = new SettingsServiceImpl(path.join(tmp, 'settings.json'));
    const ctx = { db, bus: new EventBus(), settings } as unknown as AppContext;
    const svc = new ModsService(ctx, { modsDir, assetsDir: ASSETS_DIR });
    await svc.init();
    const zip = new AdmZip();
    zip.addFile('manifest.json', Buffer.from(JSON.stringify({ id: 'e2e-mod', name: 'E2E Mod', version: '1.0.0', author: 'T', schemaVersion: 1, theme: { '--fd-accent': '#00ff88' } })));
    zip.addFile('assets/greeting.txt', Buffer.from('hello from the mod'));
    const file = path.join(tmp, 'e2e.fmod');
    fs.writeFileSync(file, zip.toBuffer());
    const result = await svc.installFile(file);
    expect(result?.ok).toBe(true);
    await svc.activate('e2e-mod');
    expect(settings.get().activeModId).toBe('e2e-mod');
    expect(await svc.readAsset('e2e-mod', 'assets/greeting.txt')).toBe('hello from the mod');
    expect(await svc.readAsset('e2e-mod', '../secret.txt')).toBeNull();
    expect(await svc.readAsset('e2e-mod', 'assets/greeting.txt')).toBe('hello from the mod');
  });
});
