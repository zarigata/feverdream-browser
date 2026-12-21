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
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-modsbad-'));
  modsDir = path.join(tmp, 'mods');
});
afterEach(() => { db?.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

async function installCtx() {
  db = new Db(path.join(tmp, 'mods.db'));
  const ctx = { db, bus: new EventBus(), settings: new SettingsServiceImpl(path.join(tmp, 'settings.json')) } as unknown as AppContext;
  const svc = new ModsService(ctx, { modsDir, assetsDir: ASSETS_DIR });
  await svc.init();
  return svc;
}

function writeFile(name: string, data: Buffer): string {
  const p = path.join(tmp, name);
  fs.writeFileSync(p, data);
  return p;
}

describe('ModsService.installFile bad inputs', () => {
  it('empty file returns error, not throw', async () => {
    const svc = await installCtx();
    const r = await svc.installFile(writeFile('empty.fmod', Buffer.alloc(0)));
    expect(r?.ok).toBe(false);
  });
  it('garbage and truncated zip return errors', async () => {
    const svc = await installCtx();
    expect((await svc.installFile(writeFile('garbage.fmod', Buffer.from('not a zip at all'))))?.ok).toBe(false);
    const zip = new AdmZip();
    zip.addFile('manifest.json', Buffer.from(JSON.stringify({ id: 'trunc-mod', name: 'T', version: '1.0.0', author: 'T', schemaVersion: 1, theme: {} })));
    const full = zip.toBuffer();
    expect((await svc.installFile(writeFile('trunc.fmod', full.subarray(0, Math.floor(full.length / 2)))) )?.ok).toBe(false);
  });
  it('missing file returns error, not throw', async () => {
    const svc = await installCtx();
    const r = await svc.installFile(path.join(tmp, 'does-not-exist.fmod'));
    expect(r?.ok).toBe(false);
  });
  it('bad install leaves a previously installed mod intact', async () => {
    const svc = await installCtx();
    const zip = new AdmZip();
    zip.addFile('manifest.json', Buffer.from(JSON.stringify({ id: 'good-mod', name: 'Good', version: '1.0.0', author: 'T', schemaVersion: 1, theme: {} })));
    expect((await svc.installFile(writeFile('good.fmod', zip.toBuffer())))?.ok).toBe(true);
    expect((await svc.installFile(writeFile('bad.fmod', Buffer.from('garbage'))))?.ok).toBe(false);
    expect(svc.list().some((m) => m.manifest.id === 'good-mod')).toBe(true);
    expect(await svc.readAsset('good-mod', 'manifest.json')).toContain('Good');
  });
  it('zip without manifest returns error and installs nothing', async () => {
    const svc = await installCtx();
    const zip = new AdmZip();
    zip.addFile('readme.txt', Buffer.from('hello'));
    const r = await svc.installFile(writeFile('nomanifest.fmod', zip.toBuffer()));
    expect(r?.ok).toBe(false);
    expect(svc.list().filter((m) => m.source !== 'builtin')).toHaveLength(0);
  });
});
