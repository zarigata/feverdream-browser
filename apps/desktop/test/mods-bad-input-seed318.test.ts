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

const makeFmod = (manifest: string, withCss = true) => {
  const zip = new AdmZip();
  zip.addFile('manifest.json', manifest);
  if (withCss) zip.addFile('mod.css', 'body { color: red; }');
  return zip.toBuffer();
};

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-mods318-'));
  modsDir = path.join(dir, 'mods');
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('ModsService bad/interrupted input seed318', () => {
  it('empty buffer install rejected, index stays empty', async () => {
    const svc = mk();
    const r = await svc.installBuffer(Buffer.alloc(0), 'file');
    expect(r.ok).toBe(false);
    expect(userMods(svc)).toEqual([]);
  });

  it('zip without manifest rejected; garbage bytes rejected', async () => {
    const svc = mk();
    const noManifest = new AdmZip(); noManifest.addFile('mod.css', 'x'); noManifest.addFile('readme.txt', 'hi');
    expect((await svc.installBuffer(noManifest.toBuffer(), 'file')).ok).toBe(false);
    expect((await svc.installBuffer(Buffer.from('not a zip at all'), 'file')).ok).toBe(false);
    expect(userMods(svc)).toEqual([]);
  });

  it('bad JSON manifest rejected; valid manifest without css still installs or rejects cleanly', async () => {
    const svc = mk();
    expect((await svc.installBuffer(makeFmod('{bad json'), 'file')).ok).toBe(false);
    const r = await svc.installBuffer(makeFmod(JSON.stringify({ id: 'nocss', name: 'NoCss', version: '1.0.0', author: 'T', schemaVersion: 1, theme: {} }), false), 'file');
    expect(r.ok).toBe(true); // no entry required: theme-only mod installs
    expect(userMods(svc).map((m) => m.manifest.id)).toContain('nocss');
  });

  it('failed install leaves previously installed mod intact', async () => {
    const svc = mk();
    const good = makeFmod(JSON.stringify({ id: 'good-mod', name: 'Good', version: '1.0.0', author: 'T', schemaVersion: 1, theme: {} }));
    expect((await svc.installBuffer(good, 'file')).ok).toBe(true);
    expect((await svc.installBuffer(Buffer.from('garbage'), 'file')).ok).toBe(false);
    expect((await svc.installBuffer(makeFmod('{bad'), 'file')).ok).toBe(false);
    expect(userMods(mk()).map((m) => m.manifest.id)).toEqual(['good-mod']);
  });

  it('interrupted write residue (.tmp) ignored; mods.json with mods as object -> empty index', () => {
    fs.mkdirSync(modsDir, { recursive: true });
    fs.writeFileSync(path.join(modsDir, 'mods.json.tmp-1-2-x'), JSON.stringify({ mods: [{ manifest: { id: 'ghost' } }] }));
    fs.writeFileSync(path.join(modsDir, 'mods.json'), JSON.stringify({ version: 1, mods: { not: 'array' } }));
    expect(userMods(mk())).toEqual([]);
  });

  it('empty mods.json file -> empty index, no crash', () => {
    fs.mkdirSync(modsDir, { recursive: true });
    fs.writeFileSync(path.join(modsDir, 'mods.json'), '');
    expect(userMods(mk())).toEqual([]);
  });
});
