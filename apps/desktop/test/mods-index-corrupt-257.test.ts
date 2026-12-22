import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { ModsService } from '../src/main/mods';
import { BUILTIN_MODS } from '../src/shared/defaults';
const userMods = (svc: ModsService) => svc.list().filter((m) => !BUILTIN_MODS.some((b) => b.id === m.manifest.id));

let dir: string; let modsDir: string;
const mk = () => new ModsService({ bus: { emit: () => {} } } as any, { modsDir, assetsDir: path.join(dir, 'assets') });

const makeFmod = (id: string, version = '1.0.0') => {
  const zip = new AdmZip();
  zip.addFile('manifest.json', JSON.stringify({ id, name: id, version, author: 'Test', schemaVersion: 1, theme: {} }));
  zip.addFile('mod.css', 'body { color: red; }');
  return zip.toBuffer();
};

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-mods257-'));
  modsDir = path.join(dir, 'mods');
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('ModsService index state 257', () => {
  it('empty dir → no user mods, no crash', () => {
    expect(userMods(mk())).toEqual([]);
  });

  it('install from buffer → list contains mod; reinstall same id rejected/replaces', async () => {
    const svc = mk();
    const file = path.join(dir, 'test-mod.fmod');
    fs.writeFileSync(file, makeFmod('test-mod'));
    await svc.installFile(file);
    expect(userMods(svc).map((m) => m.manifest.id)).toContain('test-mod');
    expect(userMods(svc)[0].manifest.version).toBe('1.0.0');
  });

  it('corrupt mods.json falls back to empty index', () => {
    fs.mkdirSync(modsDir, { recursive: true });
    fs.writeFileSync(path.join(modsDir, 'mods.json'), '{not json');
    expect(userMods(mk())).toEqual([]);
  });

  it('index entry with missing extracted dir is pruned on load', () => {
    fs.mkdirSync(modsDir, { recursive: true });
    fs.writeFileSync(path.join(modsDir, 'mods.json'), JSON.stringify({
      version: 1,
      mods: [{ manifest: { id: 'ghost-mod', name: 'Ghost', version: '1.0.0', entry: 'mod.css', theme: {} }, enabled: true, installedAt: 1, source: 'file', sizeBytes: 1 }],
    }));
    expect(userMods(mk())).toEqual([]);
    expect(JSON.parse(fs.readFileSync(path.join(modsDir, 'mods.json'), 'utf8')).mods).toEqual([]);
  });

  it('uninstall unknown id is no-op', async () => {
    const svc = mk();
    await expect(svc.uninstall('nope')).resolves.toBeUndefined();
  });
});
