import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { ModsService } from '../src/main/mods';
import type { AppContext } from '../src/main/contracts';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

const svc = (d: string) => new ModsService({} as AppContext, { modsDir: path.join(d, 'mods'), assetsDir: path.join(d, 'assets') });
const userIds = (s: ModsService) => s.list().filter((m) => m.source !== 'builtin').map((m) => m.manifest.id);
function fmod(d: string, id: string): string {
  const z = new AdmZip();
  z.addFile('manifest.json', Buffer.from(JSON.stringify({ id, name: id, version: '1.0.0', author: 't', schemaVersion: 1 })));
  z.addFile('theme.css', Buffer.from('body{}'));
  const f = path.join(d, `${id}.fmod`);
  z.writeZip(f);
  return f;
}
async function seeded(): Promise<{ d: string; index: string; full: Buffer }> {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-mods86-'));
  dirs.push(d);
  const s = svc(d);
  await s.init();
  for (const id of ['alpha', 'beta']) expect((await s.installFile(fmod(d, id)))?.ok).toBe(true);
  const index = path.join(d, 'mods', 'mods.json');
  return { d, index, full: fs.readFileSync(index) };
}

describe('mods.json damaged or missing: installed mods survive (variation 86)', () => {
  const damage: Record<string, (index: string, full: Buffer) => void> = {
    'truncated mid-write': (i, f) => fs.writeFileSync(i, f.subarray(0, Math.floor(f.length / 2))),
    empty: (i) => fs.writeFileSync(i, ''),
    missing: (i) => fs.rmSync(i),
    'zero-filled': (i, f) => fs.writeFileSync(i, Buffer.alloc(f.length)),
    'valid JSON, wrong shape': (i) => fs.writeFileSync(i, '{"version":1}'),
  };
  for (const [name, apply] of Object.entries(damage)) {
    it(`${name}: restart lists alpha+beta, next install keeps them`, async () => {
      const { d, index, full } = await seeded();
      apply(index, full);
      let s = svc(d);
      await s.init();
      expect(userIds(s)).toEqual(['alpha', 'beta']);
      expect(s.list().find((m) => m.manifest.id === 'alpha')!.sizeBytes).toBeGreaterThan(0);
      await s.installFile(fmod(d, 'gamma'));
      s = svc(d);
      await s.init();
      expect(userIds(s)).toEqual(['alpha', 'beta', 'gamma']);
      expect(fs.readFileSync(path.join(d, 'mods', 'alpha', 'theme.css'), 'utf8')).toBe('body{}');
    });
  }

  it('only dirs with a valid manifest whose id matches the dir are rebuilt; uninstalled mods stay gone', async () => {
    const { d, index } = await seeded();
    const s0 = svc(d);
    await s0.init();
    await s0.uninstall('beta');
    const mods = path.join(d, 'mods');
    fs.mkdirSync(path.join(mods, 'no-manifest'));
    fs.mkdirSync(path.join(mods, 'wrong-id'));
    fs.writeFileSync(path.join(mods, 'wrong-id', 'manifest.json'), JSON.stringify({ id: 'other', name: 'x', version: '1', author: 'a', schemaVersion: 1 }));
    fs.mkdirSync(path.join(mods, 'bad-manifest'));
    fs.writeFileSync(path.join(mods, 'bad-manifest', 'manifest.json'), '{"id":"bad-manifest"');
    fs.writeFileSync(index, '');
    const s = svc(d);
    await s.init();
    expect(userIds(s)).toEqual(['alpha']);
  });

  it('fresh profile with no index and no mods writes nothing', async () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-mods86-'));
    dirs.push(d);
    const s = svc(d);
    await s.init();
    expect(userIds(s)).toEqual([]);
    expect(fs.existsSync(path.join(d, 'mods', 'mods.json'))).toBe(false);
  });
});
