import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventBus } from '../src/main/events';
import { ModsService } from '../src/main/mods';
import type { AppContext } from '../src/main/contracts';

const dirs: string[] = [];

function makeCtx() {
  const settings = {
    get: () => ({ activeModId: null as string | null }),
    set: (patch: Record<string, unknown>) => {
      settings._state = { ...settings._state, ...patch };
    },
    _state: { activeModId: null as string | null },
  };
  return { bus: new EventBus(), settings } as unknown as AppContext;
}

function makeService(dir: string) {
  return new ModsService(makeCtx(), { modsDir: path.join(dir, 'mods'), assetsDir: path.join(dir, 'assets') });
}

const MANIFEST = {
  id: 'my-mod', name: 'My Mod', version: '1.0.0', author: 'test', description: 'test',
  theme: {}, sounds: {}, cursors: {}, layout: {},
};

function seedIndex(dir: string, mods: unknown) {
  const modsDir = path.join(dir, 'mods');
  fs.mkdirSync(modsDir, { recursive: true });
  const list = Array.isArray(mods) ? mods : (mods as { mods?: unknown[] } | undefined)?.mods ?? [];
  for (const m of list) {
    const id = (m as { manifest?: { id?: string } })?.manifest?.id;
    if (id) fs.mkdirSync(path.join(modsDir, id), { recursive: true });
  }
  fs.writeFileSync(path.join(modsDir, 'mods.json'), JSON.stringify(mods, null, 2), 'utf8');
}

function installedEntry(id: string, enabled = true) {
  return { manifest: { ...MANIFEST, id }, enabled, installedAt: 1234, source: 'file', sizeBytes: 42 };
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

describe('mods index persistence across restart', () => {
  it('valid index + dirs survive restart; builtins are always present', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-mods-'));
    dirs.push(dir);
    seedIndex(dir, { version: 1, mods: [installedEntry('my-mod')] });
    const svc = makeService(dir);
    await svc.init();
    expect(svc.list().some((m) => m.manifest.id === 'my-mod' && m.enabled)).toBe(true);
    expect(svc.list().length).toBeGreaterThan(1); // builtins + installed
  });

  it('setEnabled persists across restart; uninstall removes entry and dir', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-mods1-'));
    dirs.push(dir);
    seedIndex(dir, { version: 1, mods: [installedEntry('my-mod')] });
    const svc = makeService(dir);
    await svc.init();
    await svc.setEnabled('my-mod', false);
    const restarted = makeService(dir);
    await restarted.init();
    expect(restarted.list().find((m) => m.manifest.id === 'my-mod')?.enabled).toBe(false);
    await restarted.uninstall('my-mod');
    const again = makeService(dir);
    await again.init();
    expect(again.list().some((m) => m.manifest.id === 'my-mod')).toBe(false);
    expect(fs.existsSync(path.join(dir, 'mods', 'my-mod'))).toBe(false);
  });

  it('missing extracted dir prunes the entry and rewrites the index', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-mods2-'));
    dirs.push(dir);
    seedIndex(dir, { version: 1, mods: [installedEntry('my-mod'), installedEntry('gone-mod')] });
    fs.rmSync(path.join(dir, 'mods', 'gone-mod'), { recursive: true, force: true });
    const svc = makeService(dir);
    await svc.init();
    expect(svc.list().map((m) => m.manifest.id)).toContain('my-mod');
    expect(svc.list().map((m) => m.manifest.id)).not.toContain('gone-mod');
    const onDisk = JSON.parse(fs.readFileSync(path.join(dir, 'mods', 'mods.json'), 'utf8'));
    expect(onDisk.mods.map((m: { manifest: { id: string } }) => m.manifest.id)).toEqual(['my-mod']);
  });

  it('corrupt mods.json falls back to empty index without throwing', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-mods3-'));
    dirs.push(dir);
    const modsDir = path.join(dir, 'mods');
    fs.mkdirSync(modsDir, { recursive: true });
    fs.writeFileSync(path.join(modsDir, 'mods.json'), '{not json', 'utf8');
    const svc = makeService(dir);
    await expect(svc.init()).resolves.toBeUndefined();
    const ids = svc.list().map((m) => m.manifest.id);
    expect(ids).toContain('feverdream-default');
    expect(ids).not.toContain('my-mod');
  });

  it('legacy bare-array index is adopted; invalid ids filtered out', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-mods4-'));
    dirs.push(dir);
    seedIndex(dir, [installedEntry('my-mod'), { manifest: { id: 'BAD ID!' }, enabled: true }, null, 'junk']);
    const svc = makeService(dir);
    await svc.init();
    const ids = svc.list().map((m) => m.manifest.id);
    expect(ids).toContain('my-mod');
    expect(ids).not.toContain('BAD ID!');
  });

  it('init() cleans stale tmp/ leftovers from interrupted installs', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-mods5-'));
    dirs.push(dir);
    const tmpDir = path.join(dir, 'mods', 'tmp');
    fs.mkdirSync(tmpDir, { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'leftover.tmp'), 'x');
    const svc = makeService(dir);
    await svc.init();
    expect(fs.existsSync(path.join(tmpDir, 'leftover.tmp'))).toBe(false);
  });

  it('uninstall rejects traversal ids and builtin ids', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-mods6-'));
    dirs.push(dir);
    seedIndex(dir, { version: 1, mods: [installedEntry('my-mod')] });
    const svc = makeService(dir);
    await svc.init();
    await svc.uninstall('../evil');
    await svc.uninstall('feverdream-default');
    expect(svc.list().map((m) => m.manifest.id)).toContain('my-mod');
    expect(fs.existsSync(path.join(dir, 'mods', 'my-mod'))).toBe(true);
  });
});
