import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ModsService } from '../src/main/mods';
import type { AppContext } from '../src/main/contracts';

const dirs: string[] = [];

function freshModsDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-mods-'));
  dirs.push(dir);
  return dir;
}

const ctx = () => ({ bus: { emit() {}, on() {} } } as unknown as AppContext);

function openService(modsDir: string) {
  return new ModsService(ctx(), { modsDir, assetsDir: path.join(modsDir, 'assets') });
}

/** Installed (non-builtin) mod ids, in index order. */
const installedIds = (svc: ReturnType<typeof openService>) =>
  svc.list().filter((m) => m.source !== 'builtin').map((m) => m.manifest.id);

function entry(id: string) {
  return { manifest: { id, name: `Mod ${id}`, version: '1.0.0' }, dir: id, installedAt: 1000 };
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

describe('ModsService index restart / corrupt / prune', () => {
  it('missing index loads empty and creates dirs', () => {
    const modsDir = freshModsDir();
    const svc = openService(modsDir);
    expect(installedIds(svc)).toHaveLength(0);
    expect(svc.list().length).toBeGreaterThan(0); // builtins always present
    expect(fs.existsSync(path.join(modsDir, 'tmp'))).toBe(true);
  });

  it('valid array index with extracted dirs lists mods', () => {
    const modsDir = freshModsDir();
    fs.mkdirSync(path.join(modsDir, 'alpha'), { recursive: true });
    fs.mkdirSync(path.join(modsDir, 'beta'), { recursive: true });
    fs.writeFileSync(path.join(modsDir, 'mods.json'), JSON.stringify([entry('alpha'), entry('beta')]), 'utf8');
    expect(installedIds(openService(modsDir))).toEqual(['alpha', 'beta']);
  });

  it('{version, mods} wrapper form also loads', () => {
    const modsDir = freshModsDir();
    fs.mkdirSync(path.join(modsDir, 'gamma'), { recursive: true });
    fs.writeFileSync(path.join(modsDir, 'mods.json'), JSON.stringify({ version: 1, mods: [entry('gamma')] }), 'utf8');
    expect(installedIds(openService(modsDir))).toEqual(['gamma']);
  });

  it('entries with missing extracted dirs are pruned and the prune persists', () => {
    const modsDir = freshModsDir();
    fs.mkdirSync(path.join(modsDir, 'kept'), { recursive: true });
    fs.writeFileSync(path.join(modsDir, 'mods.json'), JSON.stringify([entry('kept'), entry('gone')]), 'utf8');
    expect(installedIds(openService(modsDir))).toEqual(['kept']);
    // Prune saved a fresh index containing only 'kept'.
    const onDisk = JSON.parse(fs.readFileSync(path.join(modsDir, 'mods.json'), 'utf8')) as { mods: Array<{ manifest: { id: string } }> };
    expect(onDisk.mods.map((m) => m.manifest.id)).toEqual(['kept']);
  });

  it('duplicate ids in the index both list; uninstall removes only the first', async () => {
    const modsDir = freshModsDir();
    fs.mkdirSync(path.join(modsDir, 'alpha'), { recursive: true });
    fs.writeFileSync(path.join(modsDir, 'mods.json'), JSON.stringify([entry('alpha'), entry('alpha')]), 'utf8');
    const svc = openService(modsDir);
    expect(installedIds(svc)).toEqual(['alpha', 'alpha']);
    await svc.uninstall('alpha');
    expect(installedIds(svc)).toEqual(['alpha']); // second copy survives
  });

  it('garbage and structurally invalid index files load empty', () => {
    for (const content of ['{not json', '[1,2]', '{"mods": "nope"}', JSON.stringify([entry('bad id!'), entry('../evil')])]) {
      const modsDir = freshModsDir();
      fs.writeFileSync(path.join(modsDir, 'mods.json'), content, 'utf8');
      expect(installedIds(openService(modsDir)), content).toHaveLength(0);
    }
  });
});
