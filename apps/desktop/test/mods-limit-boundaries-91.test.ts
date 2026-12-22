import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { ModsService } from '../src/main/mods';
import type { AppContext } from '../src/main/contracts';

// Oracle: the user-facing messages ("max 200" files, "exceeds 15 MB", "2-41 chars",
// "<= 80 chars", "<= 2000 chars") all describe inclusive limits on what is stored.
const MB15 = 15 * 1024 * 1024;
let d = '';
let svc: ModsService;
let n = 0;
beforeAll(async () => {
  d = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-lim91-'));
  svc = new ModsService({} as AppContext, { modsDir: path.join(d, 'mods'), assetsDir: path.join(d, 'a') });
  await svc.init();
});
afterAll(() => fs.rmSync(d, { recursive: true, force: true }));

const base = (o: Record<string, unknown> = {}) => ({ id: 'lim-mod', name: 'L', version: '1.0.0', author: 'a', schemaVersion: 1, ...o });
async function install(man: Record<string, unknown>, files: [string, Buffer][] = [], dirEntries: string[] = []): Promise<string> {
  const z = new AdmZip();
  z.addFile('manifest.json', Buffer.from(JSON.stringify(man)));
  for (const dir of dirEntries) z.addFile(dir, Buffer.alloc(0));
  for (const [k, v] of files) z.addFile(k, v);
  const f = path.join(d, `t${n++}.fmod`);
  z.writeZip(f);
  const r = await svc.installFile(f);
  if (r?.ok) {
    await svc.uninstall(String(man.id));
    return 'OK';
  }
  return `REJECT ${r?.error}`;
}
const files = (count: number, dir = '') => Array.from({ length: count }, (_, i) => [`${dir}f${i}.txt`, Buffer.from('x')] as [string, Buffer]);

describe('mod package limits one below / at / one above (variation 91)', () => {
  it('file count 199 / 200 / 201 (manifest included)', async () => {
    expect(await install(base(), files(198))).toBe('OK');
    expect(await install(base(), files(199))).toBe('OK');
    expect(await install(base(), files(200))).toMatch(/too many files \(max 200\)/);
  });

  it('folder entries do not count as files; raw entries stay bounded at 400', async () => {
    expect(await install(base(), files(199, 'css/'), ['css/'])).toBe('OK');
    expect(await install(base(), files(199, 'css/'), ['css/', 'img/'])).toBe('OK');
    const dirs = (k: number) => Array.from({ length: k }, (_, i) => `d${i}/`);
    expect(await install(base(), files(199), dirs(200))).toBe('OK');
    expect(await install(base(), files(199), dirs(201))).toMatch(/too many files/);
  });

  it('uncompressed total MAX-1 / MAX / MAX+1', async () => {
    const mlen = Buffer.byteLength(JSON.stringify(base()));
    expect(await install(base(), [['big.txt', Buffer.alloc(MB15 - mlen - 1, 97)]])).toBe('OK');
    expect(await install(base(), [['big.txt', Buffer.alloc(MB15 - mlen, 97)]])).toBe('OK');
    expect(await install(base(), [['big.txt', Buffer.alloc(MB15 - mlen + 1, 97)]])).toMatch(/exceeds 15 MB/);
  });

  it('id length 1 / 2 / 41 / 42', async () => {
    expect(await install(base({ id: 'a' }))).toMatch(/2-41 chars/);
    expect(await install(base({ id: 'aa' }))).toBe('OK');
    expect(await install(base({ id: 'a'.repeat(41) }))).toBe('OK');
    expect(await install(base({ id: 'a'.repeat(42) }))).toMatch(/2-41 chars/);
  });

  it('name/author 79 / 80 / 81, measured after trimming', async () => {
    for (const key of ['name', 'author']) {
      expect(await install(base({ [key]: 'n'.repeat(79) }))).toBe('OK');
      expect(await install(base({ [key]: 'n'.repeat(80) }))).toBe('OK');
      expect(await install(base({ [key]: ` ${'n'.repeat(80)} ` }))).toBe('OK');
      expect(await install(base({ [key]: 'n'.repeat(81) }))).toMatch(/<= 80 chars/);
      expect(await install(base({ [key]: ` ${'n'.repeat(81)} ` }))).toMatch(/<= 80 chars/);
    }
  });

  it('description 1999 / 2000 / 2001', async () => {
    expect(await install(base({ description: 'd'.repeat(1999) }))).toBe('OK');
    expect(await install(base({ description: 'd'.repeat(2000) }))).toBe('OK');
    expect(await install(base({ description: 'd'.repeat(2001) }))).toMatch(/<= 2000 chars/);
  });

  it('rejections leave nothing behind', () => {
    expect(fs.readdirSync(path.join(d, 'mods', 'tmp'))).toEqual([]);
    expect(fs.readdirSync(path.join(d, 'mods')).sort()).toEqual(['mods.json', 'tmp']);
  });
});
