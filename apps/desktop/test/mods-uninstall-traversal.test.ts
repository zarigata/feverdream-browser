import { describe, expect, it, beforeEach, afterEach } from 'vitest';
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
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-mods-trav-'));
  modsDir = path.join(tmp, 'mods');
});
afterEach(() => { db?.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

describe('ModsService.uninstall id safety', () => {
  it('uninstall("../../victim") must not delete outside modsDir', async () => {
    db = new Db(path.join(tmp, 'mods.db'));
    const ctx = { db, bus: new EventBus(), settings: new SettingsServiceImpl(path.join(tmp, 'settings.json')) } as unknown as AppContext;
    const svc = new ModsService(ctx, { modsDir, assetsDir: ASSETS_DIR });
    await svc.init();
    const victim = path.join(tmp, 'victim');
    fs.mkdirSync(victim);
    fs.writeFileSync(path.join(victim, 'keep.txt'), 'keep');
    await svc.uninstall('../victim');
    expect(fs.existsSync(path.join(victim, 'keep.txt'))).toBe(true);
  });
});
