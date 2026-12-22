import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { ExtensionsService } from '../src/main/extensions';

const STORE_ID = 'cjpalhdlnbpafiamejdnhcphjbkeiagm';
let dir: string;
let loaded: Set<string>;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-extorph-'));
  loaded = new Set();
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const ext = () => path.join(dir, 'ext');
const mk = async () => {
  loaded = new Set();
  const s = new ExtensionsService({
    dir: ext(), chromeVersion: '156.0.0.0',
    getSession: () => ({ extensions: { loadExtension: async (p: string) => (loaded.add(path.basename(p)), { id: `e-${path.basename(p)}` }), removeExtension: () => undefined } }),
  });
  await s.init();
  return s;
};

/** Oracle: folders a user would expect back = valid id + parseable MV2/3 manifest. */
function oracle(): string[] {
  return fs.readdirSync(ext(), { withFileTypes: true }).filter((d) => {
    if (!d.isDirectory() || !(/^[a-p]{32}$/.test(d.name) || /^local-[a-z0-9-]{1,40}$/.test(d.name))) return false;
    try {
      const m = JSON.parse(fs.readFileSync(path.join(ext(), d.name, 'manifest.json'), 'utf8'));
      return (m.manifest_version === 2 || m.manifest_version === 3) && typeof m.name === 'string';
    } catch {
      return false;
    }
  }).map((d) => d.name).sort();
}

describe('orphaned extension folders after index loss', () => {
  for (const corrupt of ['', '{"version":1,"extensions":[', 'null', '{"version":1,"extensions":[]}']) {
    it(`index ${JSON.stringify(corrupt).slice(0, 24)}: valid folders are adopted disabled, junk ignored`, async () => {
      const s = await mk();
      const z = new AdmZip();
      z.addFile('manifest.json', Buffer.from(JSON.stringify({ manifest_version: 3, name: 'Alpha', version: '1.0' })));
      fs.writeFileSync(path.join(dir, 'a.zip'), z.toBuffer());
      await s.installFromFile(path.join(dir, 'a.zip'));
      // A store-id folder, a junk-named folder, a folder with a broken manifest, a stray file.
      fs.mkdirSync(path.join(ext(), STORE_ID));
      fs.writeFileSync(path.join(ext(), STORE_ID, 'manifest.json'), JSON.stringify({ manifest_version: 2, name: 'Store', version: '2.0' }));
      fs.mkdirSync(path.join(ext(), 'Not-An-Id'));
      fs.writeFileSync(path.join(ext(), 'Not-An-Id', 'manifest.json'), JSON.stringify({ manifest_version: 3, name: 'X', version: '1' }));
      fs.mkdirSync(path.join(ext(), 'local-broken'));
      fs.writeFileSync(path.join(ext(), 'local-broken', 'manifest.json'), '{');
      fs.writeFileSync(path.join(ext(), 'local-file'), 'x');
      fs.writeFileSync(path.join(ext(), 'extensions.json'), corrupt);

      const again = await mk();
      const list = again.list();
      expect(list.map((e) => e.id).sort()).toEqual(oracle());
      expect(list.every((e) => !e.enabled && !e.running)).toBe(true);
      expect(loaded.size).toBe(0);
      expect(list.find((e) => e.id === STORE_ID)?.source).toBe('webstore');
      // Persisted: a second restart sees the same set without re-adopting duplicates.
      const third = await mk();
      expect(third.list().map((e) => e.id).sort()).toEqual(oracle());
    });
  }

  it('indexed extensions keep their state; only unindexed folders are adopted', async () => {
    const s = await mk();
    const z = new AdmZip();
    z.addFile('manifest.json', Buffer.from(JSON.stringify({ manifest_version: 3, name: 'Alpha', version: '1.0' })));
    fs.writeFileSync(path.join(dir, 'a.zip'), z.toBuffer());
    await s.installFromFile(path.join(dir, 'a.zip'));
    fs.mkdirSync(path.join(ext(), 'local-beta'));
    fs.writeFileSync(path.join(ext(), 'local-beta', 'manifest.json'), JSON.stringify({ manifest_version: 3, name: 'Beta', version: '1.0' }));
    const again = await mk();
    expect(again.list().map((e) => [e.id, e.enabled, e.running])).toEqual([['local-alpha', true, true], ['local-beta', false, false]]);
  });
});
