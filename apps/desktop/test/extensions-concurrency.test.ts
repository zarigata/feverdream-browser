import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { ExtensionsService } from '../src/main/extensions';

let dir: string;
let loaded: Map<string, string>;
let delays: number[];
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-extcc-'));
  loaded = new Map();
  delays = [];
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const mk = async () => {
  const s = new ExtensionsService({
    dir: path.join(dir, 'ext'), chromeVersion: '156.0.0.0',
    getSession: () => ({
      extensions: {
        // Slow, out-of-order completions: each load takes the next scripted delay.
        loadExtension: async (p: string) => {
          await new Promise((r) => setTimeout(r, delays.shift() ?? 0));
          const id = `e-${path.basename(p)}`;
          loaded.set(id, p);
          return { id };
        },
        removeExtension: (id: string) => void loaded.delete(id),
      },
    }),
  });
  await s.init();
  return s;
};
const pkgFile = (name: string, ver: string, tag: string) => {
  const z = new AdmZip();
  z.addFile('manifest.json', Buffer.from(JSON.stringify({ manifest_version: 3, name, version: ver })));
  const f = path.join(dir, `${tag}.zip`);
  fs.writeFileSync(f, z.toBuffer());
  return f;
};
const leftovers = () => fs.readdirSync(path.join(dir, 'ext')).filter((n) => n.startsWith('.staging-') || n.includes('.old-'));

describe('ExtensionsService concurrent operations', () => {
  it('enable then disable before the load finishes ends disabled and unloaded', async () => {
    const s = await mk();
    await s.installFromFile(pkgFile('Alpha', '1.0', 'a'));
    await s.setEnabled('local-alpha', false);
    delays = [30];
    await Promise.all([s.setEnabled('local-alpha', true), s.setEnabled('local-alpha', false)]);
    expect(s.list().map((e) => [e.enabled, e.running])).toEqual([[false, false]]);
    expect([...loaded.keys()]).toEqual([]);
  });

  it('rapid enable/disable/enable x10 ends in the last requested state', async () => {
    const s = await mk();
    await s.installFromFile(pkgFile('Alpha', '1.0', 'a'));
    delays = Array.from({ length: 20 }, (_, i) => (i * 7) % 13);
    const ops: Promise<void>[] = [];
    for (let i = 0; i < 10; i++) ops.push(s.setEnabled('local-alpha', i % 2 === 1));
    await Promise.all(ops);
    expect(s.list().map((e) => [e.enabled, e.running])).toEqual([[true, true]]);
    expect(loaded.size).toBe(1);
  });

  it('double-clicked install of two versions: last one wins, one load, no leftovers', async () => {
    const s = await mk();
    delays = [25, 0];
    const [a, b] = await Promise.all([s.installFromFile(pkgFile('Alpha', '1.0', 'a')), s.installFromFile(pkgFile('Alpha', '2.0', 'b'))]);
    expect([a.ok, b.ok]).toEqual([true, true]);
    expect(s.list().map((e) => [e.version, e.running])).toEqual([['2.0', true]]);
    expect(loaded.size).toBe(1);
    expect(leftovers()).toEqual([]);
  });

  it('install racing remove: remove issued after install leaves nothing behind', async () => {
    const s = await mk();
    delays = [25];
    await Promise.all([s.installFromFile(pkgFile('Alpha', '1.0', 'a')), s.remove('local-alpha')]);
    expect(s.list()).toEqual([]);
    expect(loaded.size).toBe(0);
    expect(fs.existsSync(path.join(dir, 'ext', 'local-alpha'))).toBe(false);
  });
});
