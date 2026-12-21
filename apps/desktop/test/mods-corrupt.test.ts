import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-mods-corrupt-'));
  modsDir = path.join(tmp, 'mods');
});
afterEach(() => { db?.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

function makeCtx(): AppContext {
  db = new Db(path.join(tmp, 'mods.db'));
  const settingsPath = path.join(tmp, 'settings.json');
  return { db, bus: new EventBus(), settings: new SettingsServiceImpl(settingsPath), settingsPath } as unknown as AppContext;
}
function goodZip(): string {
  const zip = new AdmZip();
  zip.addFile('manifest.json', Buffer.from(JSON.stringify({ id: 'test-mod', name: 'Test Mod', version: '1.0.0', author: 'T', schemaVersion: 1, theme: { '--fd-accent': '#ff00aa' } })));
  const file = path.join(tmp, 'good.fmod');
  fs.writeFileSync(file, zip.toBuffer());
  return file;
}
const install = async (ctx: AppContext) => {
  const svc = new ModsService(ctx, { modsDir, assetsDir: ASSETS_DIR });
  await svc.init();
  return svc;
};

describe('ModsService corrupt index / reinstall / restart', () => {
  it('corrupt mods.json (scalar, array, bad entries) falls back to builtins only', async () => {
    for (const payload of ['not json', '42', '"str"', '[1,2,3]', '{"mods":[{"manifest":{"id":"Bad Id!"}},null,{"manifest":{"id":"ok-mod"}}]}']) {
      const ctx = makeCtx();
      fs.mkdirSync(modsDir, { recursive: true });
      fs.writeFileSync(path.join(modsDir, 'mods.json'), payload);
      const svc = await install(ctx);
      expect(svc.list().map((m) => m.manifest.id)).toEqual(['feverdream-default', 'gx-neon', 'paper-light']);
      expect(svc.list().filter((m) => m.source !== 'builtin')).toHaveLength(0);
      db.close();
    }
  });

  it('reinstalling same id replaces in place, no duplicate index entries', async () => {
    const ctx = makeCtx();
    const svc = await install(ctx);
    expect((await svc.installFile(goodZip()))?.ok).toBe(true);
    expect((await svc.installFile(goodZip()))?.ok).toBe(true);
    expect(svc.list().filter((m) => m.manifest.id === 'test-mod')).toHaveLength(1);
    const index = JSON.parse(fs.readFileSync(path.join(modsDir, 'mods.json'), 'utf8'));
    expect(index.mods.filter((m: any) => m.manifest.id === 'test-mod')).toHaveLength(1);
  });

  it('disabled state survives restart; missing extracted dir is pruned on load', async () => {
    const ctx = makeCtx();
    const svc = await install(ctx);
    await svc.installFile(goodZip());
    await svc.setEnabled('test-mod', false);
    const svc2 = await install(ctx);
    expect(svc2.list().find((m) => m.manifest.id === 'test-mod')?.enabled).toBe(false);
    fs.rmSync(path.join(modsDir, 'test-mod'), { recursive: true, force: true });
    const svc3 = await install(ctx);
    expect(svc3.list().some((m) => m.manifest.id === 'test-mod')).toBe(false);
  });
});
