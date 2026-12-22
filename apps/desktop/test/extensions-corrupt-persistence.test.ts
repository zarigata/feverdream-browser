import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { ExtensionsService } from '../src/main/extensions';

const rng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

let dir: string;
let loaded: Set<string>;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-extcor-'));
  loaded = new Set();
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const ext = () => path.join(dir, 'ext');
const mk = async () => {
  loaded = new Set();
  const s = new ExtensionsService({
    dir: ext(), chromeVersion: '156.0.0.0',
    getSession: () => ({ extensions: { loadExtension: async (p: string) => (loaded.add(path.basename(p)), { id: `e-${path.basename(p)}` }), removeExtension: (id: string) => void loaded.delete(id.slice(2)) } }),
  });
  await s.init();
  return s;
};
const install = async (s: ExtensionsService, name: string) => {
  const z = new AdmZip();
  z.addFile('manifest.json', Buffer.from(JSON.stringify({ manifest_version: 3, name, version: '1.0' })));
  const f = path.join(dir, `${name}.zip`);
  fs.writeFileSync(f, z.toBuffer());
  expect((await s.installFromFile(f)).ok).toBe(true);
};

describe('extensions persistence under corruption', () => {
  it('a transiently unreadable manifest (zeroed by the filesystem) does not forget the extension', async () => {
    const s = await mk();
    await install(s, 'Alpha');
    await install(s, 'Beta');
    await s.setEnabled('local-beta', false);
    const mf = path.join(ext(), 'local-beta', 'manifest.json');
    const good = fs.readFileSync(mf);
    fs.writeFileSync(mf, '');
    const broken = await mk();
    expect(broken.list().map((e) => e.id)).toEqual(['local-alpha']);
    fs.writeFileSync(mf, good);
    const repaired = await mk();
    expect(repaired.list().map((e) => [e.id, e.enabled])).toEqual([['local-alpha', true], ['local-beta', false]]);
    expect([...loaded]).toEqual(['local-alpha']);
  });

  it('a deleted extension folder is pruned from the index', async () => {
    const s = await mk();
    await install(s, 'Alpha');
    fs.rmSync(path.join(ext(), 'local-alpha'), { recursive: true });
    await mk();
    expect(JSON.parse(fs.readFileSync(path.join(ext(), 'extensions.json'), 'utf8')).extensions).toEqual([]);
  });

  for (const seed of [9, 314, 2718]) {
    it(`seed ${seed}: 200 random corruptions of extensions.json never throw and keep invariants`, async () => {
      const s = await mk();
      await install(s, 'Alpha');
      await install(s, 'Beta');
      const idx = path.join(ext(), 'extensions.json');
      const pristine = fs.readFileSync(idx);
      const r = rng(seed);
      for (let i = 0; i < 200; i++) {
        const buf = Buffer.from(pristine);
        const mode = Math.floor(r() * 3);
        if (mode === 0) fs.writeFileSync(idx, buf.subarray(0, Math.floor(r() * buf.length)));
        else if (mode === 1) {
          for (let k = 0; k < 1 + Math.floor(r() * 4); k++) buf[Math.floor(r() * buf.length)] = Math.floor(r() * 256);
          fs.writeFileSync(idx, buf);
        } else fs.writeFileSync(idx, JSON.stringify({ version: 1, extensions: [{ id: 'local-alpha', enabled: r() < 0.5, source: 'zip?', installedAt: 'x' }, { id: 'local-alpha' }, null, 5] }));
        const again = await mk();
        const ids = again.list().map((e) => e.id);
        const ctx = `seed=${seed} i=${i} mode=${mode}`;
        expect(new Set(ids).size, ctx).toBe(ids.length);
        for (const id of ids) expect(['local-alpha', 'local-beta'], ctx).toContain(id);
        expect([...loaded].sort(), ctx).toEqual(again.list().filter((e) => e.enabled).map((e) => e.id).sort());
        fs.writeFileSync(idx, pristine);
      }
    });
  }
});
