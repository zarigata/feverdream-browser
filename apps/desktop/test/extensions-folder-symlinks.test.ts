import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ExtensionsService } from '../src/main/extensions';

let dir: string;
beforeEach(() => void (dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-extln-'))));
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const mk = async (extra: { maxUnpackedBytes?: number; maxPackageEntries?: number } = {}) => {
  const s = new ExtensionsService({ dir: path.join(dir, 'ext'), getSession: () => ({ extensions: { loadExtension: async () => ({ id: 'x' }), removeExtension: () => undefined } }), chromeVersion: '156.0.0.0', ...extra });
  await s.init();
  return s;
};

function walk(root: string): { links: string[]; files: string[] } {
  const out = { links: [] as string[], files: [] as string[] };
  for (const e of fs.readdirSync(root, { recursive: true, withFileTypes: true }) as fs.Dirent[]) {
    const rel = path.relative(root, path.join(e.parentPath ?? (e as unknown as { path: string }).path, e.name));
    if (e.isSymbolicLink()) out.links.push(rel);
    else if (e.isFile()) out.files.push(rel);
  }
  return out;
}

describe('load unpacked folder', () => {
  it('never copies symlinks that point outside the folder (file or directory)', async () => {
    const outside = path.join(dir, 'outside');
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'TOP SECRET');
    const src = path.join(dir, 'src');
    fs.mkdirSync(path.join(src, 'js'), { recursive: true });
    fs.writeFileSync(path.join(src, 'manifest.json'), JSON.stringify({ manifest_version: 3, name: 'Linky', version: '1.0' }));
    fs.writeFileSync(path.join(src, 'js', 'a.js'), '1');
    fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(src, 'leak.txt'));
    fs.symlinkSync(outside, path.join(src, 'leakdir'));
    fs.symlinkSync(src, path.join(src, 'js', 'loop'));

    const r = await (await mk()).installFromFolder(src);
    expect(r).toMatchObject({ ok: true, extension: { id: 'local-linky' } });
    const tree = walk(path.join(dir, 'ext', 'local-linky'));
    expect(tree.links).toEqual([]);
    expect(tree.files.sort()).toEqual(['js/a.js', 'manifest.json']);
  });

  it('a symlinked manifest.json is refused', async () => {
    const src = path.join(dir, 'src2');
    fs.mkdirSync(src);
    fs.writeFileSync(path.join(dir, 'm.json'), JSON.stringify({ manifest_version: 3, name: 'M', version: '1.0' }));
    fs.symlinkSync(path.join(dir, 'm.json'), path.join(src, 'manifest.json'));
    expect((await (await mk()).installFromFolder(src)).ok).toBe(false);
  });

  it('size cap: -1 / 0 / +1 bytes around the limit, and nothing is left staged on failure', async () => {
    const src = path.join(dir, 'big');
    fs.mkdirSync(src);
    const manifest = JSON.stringify({ manifest_version: 3, name: 'Big', version: '1.0' });
    fs.writeFileSync(path.join(src, 'manifest.json'), manifest);
    fs.writeFileSync(path.join(src, 'blob.bin'), Buffer.alloc(1000));
    const total = Buffer.byteLength(manifest) + 1000;
    expect((await (await mk({ maxUnpackedBytes: total + 1 })).installFromFolder(src)).ok).toBe(true);
    expect((await (await mk({ maxUnpackedBytes: total })).installFromFolder(src)).ok).toBe(true);
    const r = await (await mk({ maxUnpackedBytes: total - 1 })).installFromFolder(src);
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/too large/) });
    expect(fs.readdirSync(path.join(dir, 'ext')).filter((n) => n.startsWith('.staging-'))).toEqual([]);
  });
});
