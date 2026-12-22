import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { ModsService } from '../src/main/mods';
import type { AppContext } from '../src/main/contracts';

// Oracle: whatever is under modsDir after a failed operation is exactly what the
// user had before it, so an index rebuild (damaged mods.json) agrees with the index.
const dirs: string[] = [];
afterEach(() => { vi.restoreAllMocks(); for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

const svc = (d: string) => new ModsService({} as AppContext, { modsDir: path.join(d, 'mods'), assetsDir: path.join(d, 'a') });
const userIds = (s: ModsService) => s.list().filter((m) => m.source !== 'builtin').map((m) => m.manifest.id);
function fmod(d: string, id: string, wall = 'PNG'): string {
  const z = new AdmZip();
  z.addFile('manifest.json', Buffer.from(JSON.stringify({ id, name: id, version: '1.0.0', author: 't', schemaVersion: 1, wallpaper: 'wall.png' })));
  z.addFile('wall.png', Buffer.from(wall));
  const f = path.join(d, `${id}-${wall}.fmod`);
  z.writeZip(f);
  return f;
}
async function profile(): Promise<{ d: string; s: ModsService }> {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-mods89-'));
  dirs.push(d);
  const s = svc(d);
  await s.init();
  expect((await s.installFile(fmod(d, 'alpha')))?.ok).toBe(true);
  return { d, s };
}
async function restartBoth(d: string): Promise<{ intact: string[]; damaged: string[] }> {
  let s = svc(d);
  await s.init();
  const intact = userIds(s);
  fs.writeFileSync(path.join(d, 'mods', 'mods.json'), '');
  s = svc(d);
  await s.init();
  return { intact, damaged: userIds(s) };
}
function failWritesOf(file: string) {
  const real = fs.writeFileSync;
  vi.spyOn(fs, 'writeFileSync').mockImplementation(((p: fs.PathOrFileDescriptor, ...rest: unknown[]) => {
    if (String(p).endsWith(path.sep + file)) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
    return (real as (...a: unknown[]) => void)(p, ...rest);
  }) as typeof fs.writeFileSync);
}

describe('interrupted mod install/upgrade/uninstall vs index rebuild (variation 89)', () => {
  it('uninstall whose delete fails does not come back after a damaged index', async () => {
    const { d, s } = await profile();
    expect((await s.installFile(fmod(d, 'beta')))?.ok).toBe(true);
    const real = fs.rmSync;
    vi.spyOn(fs, 'rmSync').mockImplementation(((p: fs.PathLike, o?: fs.RmOptions) => {
      if (String(p).endsWith(path.sep + 'beta') || String(p).includes('trash-')) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
      return real(p, o);
    }) as typeof fs.rmSync);
    await s.uninstall('beta');
    vi.restoreAllMocks();
    expect(userIds(s)).toEqual(['alpha']);
    expect(await restartBoth(d)).toEqual({ intact: ['alpha'], damaged: ['alpha'] });
    expect(fs.readdirSync(path.join(d, 'mods', 'tmp'))).toEqual([]);
  });

  it('install that fails mid-extract leaves nothing to revive', async () => {
    const { d, s } = await profile();
    failWritesOf('wall.png');
    expect((await s.installFile(fmod(d, 'gamma')))?.ok).toBe(false);
    vi.restoreAllMocks();
    expect(fs.existsSync(path.join(d, 'mods', 'gamma'))).toBe(false);
    expect(await restartBoth(d)).toEqual({ intact: ['alpha'], damaged: ['alpha'] });
  });

  it('upgrade that fails mid-extract keeps the previous working version', async () => {
    const { d, s } = await profile();
    failWritesOf('wall.png');
    expect((await s.installFile(fmod(d, 'alpha', 'NEW')))?.ok).toBe(false);
    vi.restoreAllMocks();
    expect(fs.readFileSync(path.join(d, 'mods', 'alpha', 'wall.png'), 'utf8')).toBe('PNG');
    expect(await restartBoth(d)).toEqual({ intact: ['alpha'], damaged: ['alpha'] });
  });

  it('successful upgrade swaps content and leaves no staging dirs', async () => {
    const { d, s } = await profile();
    expect((await s.installFile(fmod(d, 'alpha', 'NEW')))?.ok).toBe(true);
    expect(fs.readFileSync(path.join(d, 'mods', 'alpha', 'wall.png'), 'utf8')).toBe('NEW');
    expect(fs.readdirSync(path.join(d, 'mods', 'tmp'))).toEqual([]);
    expect(userIds(s)).toEqual(['alpha']);
  });
});
