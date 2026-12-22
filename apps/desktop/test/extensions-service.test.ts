import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { ExtensionsService, type ExtensionSessionLike } from '../src/main/extensions';

const STORE_ID = 'cjpalhdlnbpafiamejdnhcphjbkeiagm';
let dir: string;
let loaded: Map<string, string>;
let failLoad: boolean;

const session = (): ExtensionSessionLike => ({
  extensions: {
    loadExtension: async (p: string) => {
      if (failLoad) throw new Error('boom');
      const id = `e-${path.basename(p)}`;
      loaded.set(id, p);
      return { id };
    },
    removeExtension: (id: string) => void loaded.delete(id),
  },
});

const pkg = (manifest: object, extra: Record<string, string | Buffer> = {}) => {
  const z = new AdmZip();
  z.addFile('manifest.json', Buffer.from(JSON.stringify(manifest)));
  for (const [n, c] of Object.entries(extra)) z.addFile(n, Buffer.isBuffer(c) ? c : Buffer.from(c));
  return z.toBuffer();
};
const mk = (fetchImpl?: typeof fetch) => new ExtensionsService({ dir: path.join(dir, 'extensions'), getSession: session, chromeVersion: '156.0.0.0', fetchImpl });
const writePkg = (name: string, buf: Buffer) => { const f = path.join(dir, name); fs.writeFileSync(f, buf); return f; };

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-ext-'));
  loaded = new Map();
  failLoad = false;
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('ExtensionsService', () => {
  it('installs a zip, loads it, exposes popup URL and survives restart', async () => {
    const svc = mk();
    await svc.init();
    const file = writePkg('a.zip', pkg({ manifest_version: 3, name: 'Alpha', version: '1.0', action: { default_popup: 'p.html' } }, { 'p.html': '<p>hi</p>' }));
    const r = await svc.installFromFile(file);
    expect(r).toMatchObject({ ok: true, extension: { id: 'local-alpha', name: 'Alpha', running: true, hasPopup: true } });
    expect(svc.popupUrl('local-alpha')).toBe('chrome-extension://e-local-alpha/p.html');

    loaded.clear();
    const again = mk();
    await again.init();
    expect(again.list().map((e) => [e.id, e.running])).toEqual([['local-alpha', true]]);
  });

  it('disable unloads, enable reloads, remove deletes files', async () => {
    const svc = mk();
    await svc.init();
    await svc.installFromFile(writePkg('a.zip', pkg({ manifest_version: 3, name: 'Alpha', version: '1.0' })));
    await svc.setEnabled('local-alpha', false);
    expect(loaded.size).toBe(0);
    expect(svc.list()[0]).toMatchObject({ enabled: false, running: false });
    await svc.setEnabled('local-alpha', true);
    expect(loaded.size).toBe(1);
    await svc.remove('local-alpha');
    expect(svc.list()).toEqual([]);
    expect(fs.existsSync(path.join(dir, 'extensions', 'local-alpha'))).toBe(false);
    await svc.remove('../../etc');
  });

  it('a bad update leaves the installed version intact', async () => {
    const svc = mk();
    await svc.init();
    await svc.installFromFile(writePkg('v1.zip', pkg({ manifest_version: 3, name: 'Alpha', version: '1.0' })));
    const bad = await svc.installFromFile(writePkg('v2.zip', pkg({ manifest_version: 3, name: 'Alpha', version: 'not.a.version' })));
    expect(bad.ok).toBe(false);
    expect(svc.list().map((e) => e.version)).toEqual(['1.0']);
    const good = await svc.installFromFile(writePkg('v3.zip', pkg({ manifest_version: 3, name: 'Alpha', version: '2.0' })));
    expect(good).toMatchObject({ ok: true, extension: { version: '2.0' } });
    expect(svc.list()).toHaveLength(1);
    expect(fs.readdirSync(path.join(dir, 'extensions')).filter((n) => n.startsWith('.staging') || n.includes('.old-'))).toEqual([]);
  });

  it('load failure is reported per extension, not thrown', async () => {
    const svc = mk();
    await svc.init();
    failLoad = true;
    const r = await svc.installFromFile(writePkg('a.zip', pkg({ manifest_version: 3, name: 'Alpha', version: '1.0' })));
    expect(r).toMatchObject({ ok: true, extension: { running: false, error: 'boom' } });
  });

  it('localized names resolve from default_locale', async () => {
    const svc = mk();
    await svc.init();
    const buf = pkg({ manifest_version: 3, name: '__MSG_extName__', version: '1', default_locale: 'en' }, {
      '_locales/en/messages.json': JSON.stringify({ extName: { message: 'Dark Reader' } }),
    });
    const r = await svc.installFromFile(writePkg('d.zip', buf));
    expect(r).toMatchObject({ ok: true, extension: { name: 'Dark Reader' } });
  });

  it('Web Store install: id from URL, CRX3 payload, HTTP and empty failures', async () => {
    const zip = pkg({ manifest_version: 3, name: 'Store Ext', version: '3.1' });
    const header = Buffer.alloc(12);
    header.write('Cr24', 0, 'latin1');
    header.writeUInt32LE(3, 4);
    header.writeUInt32LE(0, 8);
    const crx = Buffer.concat([header, zip]);
    const fetchImpl = vi.fn(async (url: string) => {
      expect(url).toContain(`id%3D${STORE_ID}`);
      return new Response(crx, { status: 200 });
    }) as unknown as typeof fetch;
    const svc = mk(fetchImpl);
    await svc.init();
    const r = await svc.installFromWebStore(`https://chromewebstore.google.com/detail/x/${STORE_ID}`);
    expect(r).toMatchObject({ ok: true, extension: { id: STORE_ID, source: 'webstore', name: 'Store Ext' } });

    const notFound = mk((async () => new Response('', { status: 404 })) as unknown as typeof fetch);
    expect(await notFound.installFromWebStore(STORE_ID)).toMatchObject({ ok: false, error: 'Web Store download failed (HTTP 404)' });
    const empty = mk((async () => new Response(new Uint8Array(0), { status: 200 })) as unknown as typeof fetch);
    expect((await empty.installFromWebStore(STORE_ID)).ok).toBe(false);
    expect(await svc.installFromWebStore('not an id')).toMatchObject({ ok: false });
  });

  it('corrupt index, orphan staging dirs and missing folders recover on init', async () => {
    const root = path.join(dir, 'extensions');
    fs.mkdirSync(path.join(root, '.staging-local-x-1-2'), { recursive: true });
    fs.writeFileSync(path.join(root, 'extensions.json'), JSON.stringify({ version: 1, extensions: [
      { id: 'local-ghost', enabled: true }, { id: '../evil', enabled: true }, { id: 'local-ghost', enabled: false },
    ] }));
    const svc = mk();
    await svc.init();
    expect(svc.list()).toEqual([]);
    expect(fs.readdirSync(root).filter((n) => n.startsWith('.staging'))).toEqual([]);

    fs.writeFileSync(path.join(root, 'extensions.json'), '{not json');
    const svc2 = mk();
    await svc2.init();
    expect(svc2.list()).toEqual([]);
  });

  it('load unpacked folder copies files and skips AppleDouble sidecars', async () => {
    const src = path.join(dir, 'unpacked');
    fs.mkdirSync(src);
    fs.writeFileSync(path.join(src, 'manifest.json'), JSON.stringify({ manifest_version: 3, name: 'Dev Ext', version: '0.1' }));
    fs.writeFileSync(path.join(src, '._manifest.json'), 'junk');
    const svc = mk();
    await svc.init();
    const r = await svc.installFromFolder(src);
    expect(r).toMatchObject({ ok: true, extension: { id: 'local-dev-ext', source: 'folder' } });
    expect(fs.existsSync(path.join(dir, 'extensions', 'local-dev-ext', '._manifest.json'))).toBe(false);
    expect(await svc.installFromFolder(path.join(dir, 'missing'))).toMatchObject({ ok: false });
  });
});

describe('ExtensionsService crash recovery mid-swap', () => {
  const v = (ver: string) => pkg({ manifest_version: 3, name: 'Alpha', version: ver });
  const extDir = () => path.join(dir, 'extensions');

  it('crash after live->backup rename (live missing) restores the backup on boot', async () => {
    const svc = mk();
    await svc.init();
    await svc.installFromFile(writePkg('a.zip', v('1.0')));
    fs.renameSync(path.join(extDir(), 'local-alpha'), path.join(extDir(), 'local-alpha.old-123'));
    fs.mkdirSync(path.join(extDir(), '.staging-local-alpha-1-2'));
    const again = mk();
    await again.init();
    expect(again.list().map((e) => [e.id, e.version, e.running])).toEqual([['local-alpha', '1.0', true]]);
    expect(fs.readdirSync(extDir()).filter((n) => n.includes('.old-') || n.startsWith('.staging-'))).toEqual([]);
  });

  it('crash after staging->live swap (backup left behind) keeps the new version', async () => {
    const svc = mk();
    await svc.init();
    await svc.installFromFile(writePkg('a.zip', v('1.0')));
    fs.cpSync(path.join(extDir(), 'local-alpha'), path.join(extDir(), 'local-alpha.old-5'), { recursive: true });
    await svc.installFromFile(writePkg('b.zip', v('2.0')));
    const again = mk();
    await again.init();
    expect(again.list().map((e) => e.version)).toEqual(['2.0']);
    expect(fs.existsSync(path.join(extDir(), 'local-alpha.old-5'))).toBe(false);
  });

  it('two orphan backups: newest restored, older reaped', async () => {
    const svc = mk();
    await svc.init();
    await svc.installFromFile(writePkg('a.zip', v('1.0')));
    const live = path.join(extDir(), 'local-alpha');
    fs.cpSync(live, path.join(extDir(), 'local-alpha.old-9'), { recursive: true });
    const mf = path.join(extDir(), 'local-alpha.old-9', 'manifest.json');
    fs.writeFileSync(mf, JSON.stringify({ manifest_version: 3, name: 'Alpha', version: '0.9' }));
    fs.renameSync(live, path.join(extDir(), 'local-alpha.old-10'));
    const again = mk();
    await again.init();
    expect(again.list().map((e) => e.version)).toEqual(['1.0']);
    expect(fs.readdirSync(extDir()).filter((n) => n.includes('.old-'))).toEqual([]);
  });
});
