import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AdmZip from 'adm-zip';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { EventBus } from '../src/main/events';
import { SettingsServiceImpl } from '../src/main/settings';
import { ModsService } from '../src/main/mods';
import type { AppContext } from '../src/main/contracts';
import type { InstalledMod } from '../src/shared/types';

const ASSETS_DIR = path.resolve(__dirname, '..', 'assets');

let tmp = '';
let modsDir = '';
let db: Db;

function makeCtx(): AppContext {
  db = new Db(path.join(tmp, 'mods.db'));
  const settingsPath = path.join(tmp, 'settings.json');
  const settings = new SettingsServiceImpl(settingsPath);
  const bus = new EventBus();
  return { db, bus, settings, settingsPath } as unknown as AppContext;
}

function validManifest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'test-mod',
    name: 'Test Mod',
    version: '1.0.0',
    author: 'Tester',
    description: 'A test mod',
    schemaVersion: 1,
    theme: { '--fd-accent': '#ff00aa', '--fd-bg': '#101010' },
    wallpaper: 'wallpaper.png',
    sounds: { click: 'sounds/click.wav', tabOpen: 'sounds/tab-open.wav' },
    ...overrides,
  };
}

function buildZip(entries: Record<string, Buffer | string>): Buffer {
  const zip = new AdmZip();
  for (const [name, data] of Object.entries(entries)) {
    zip.addFile(name, Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8'));
  }
  return zip.toBuffer();
}

const WAV_BYTES = Buffer.from(
  fs.readFileSync(path.join(ASSETS_DIR, 'audio', 'click.wav')),
);
const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

function writeZipFile(name: string, entries: Record<string, Buffer | string>): string {
  const file = path.join(tmp, name);
  fs.writeFileSync(file, buildZip(entries));
  return file;
}

function goodEntries(): Record<string, Buffer | string> {
  return {
    'manifest.json': JSON.stringify(validManifest()),
    'theme.css': '.fd-root { --fd-accent: #ff00aa; }',
    'wallpaper.png': PNG_BYTES,
    'sounds/click.wav': WAV_BYTES,
    'sounds/tab-open.wav': WAV_BYTES,
  };
}

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-mods-test-'));
  modsDir = path.join(tmp, 'mods');
});

afterEach(() => {
  db?.close();
  db = undefined as unknown as Db;
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
});

describe('ModsService', () => {
  it('lists the three builtin mods and seeds dirs on init', async () => {
    const ctx = makeCtx();
    const svc = new ModsService(ctx, { modsDir, assetsDir: ASSETS_DIR });
    await svc.init();
    expect(fs.existsSync(modsDir)).toBe(true);
    expect(fs.existsSync(path.join(modsDir, 'tmp'))).toBe(true);

    const mods = svc.list();
    expect(mods.map((m) => m.manifest.id)).toEqual(['feverdream-default', 'gx-neon', 'paper-light']);
    expect(mods.every((m) => m.source === 'builtin' && m.enabled)).toBe(true);
    expect(await svc.getManifest('gx-neon')).toMatchObject({ id: 'gx-neon', name: 'Neon Rift' });
    expect(await svc.getManifest('nope')).toBeNull();
    // Active mod falls back to the default builtin when unset.
    expect(svc.activeMod()?.manifest.id).toBe('feverdream-default');
  });

  it('installs a valid .fmod, persists the index and emits changes', async () => {
    const ctx = makeCtx();
    const changes: InstalledMod[][] = [];
    const svc = new ModsService(ctx, { modsDir, assetsDir: ASSETS_DIR, onChanged: (m) => changes.push(m) });
    await svc.init();

    const file = writeZipFile('good.fmod', goodEntries());
    const result = await svc.installFile(file);
    expect(result?.ok).toBe(true);
    expect(result?.mod?.manifest.id).toBe('test-mod');
    expect(result?.mod?.source).toBe('file');
    expect(result?.mod?.enabled).toBe(true);
    expect(result?.mod?.sizeBytes).toBeGreaterThan(0);
    expect(result?.mod?.manifest.theme).toEqual({ '--fd-accent': '#ff00aa', '--fd-bg': '#101010' });
    expect(changes).toHaveLength(1);

    // Files extracted under modsDir/<id>.
    expect(fs.existsSync(path.join(modsDir, 'test-mod', 'manifest.json'))).toBe(true);
    expect(fs.existsSync(path.join(modsDir, 'test-mod', 'theme.css'))).toBe(true);
    expect(fs.existsSync(path.join(modsDir, 'test-mod', 'sounds', 'click.wav'))).toBe(true);

    // Index persisted + survives a fresh service instance.
    const index = JSON.parse(fs.readFileSync(path.join(modsDir, 'mods.json'), 'utf8')) as { mods: unknown[] };
    expect(index.mods).toHaveLength(1);
    const svc2 = new ModsService(ctx, { modsDir, assetsDir: ASSETS_DIR });
    await svc2.init();
    expect(svc2.list().map((m) => m.manifest.id)).toContain('test-mod');
    expect(svc2.list()).toHaveLength(4);

    // enable/disable.
    await svc2.setEnabled('test-mod', false);
    expect(svc2.list().find((m) => m.manifest.id === 'test-mod')?.enabled).toBe(false);

    // readAsset: binary → data URL, text → raw text.
    const wav = await svc2.readAsset('test-mod', 'sounds/click.wav');
    expect(wav?.startsWith('data:audio/wav;base64,')).toBe(true);
    const png = await svc2.readAsset('test-mod', 'wallpaper.png');
    expect(png?.startsWith('data:image/png;base64,')).toBe(true);
    const css = await svc2.readAsset('test-mod', 'theme.css');
    expect(css).toBe('.fd-root { --fd-accent: #ff00aa; }');
    // Traversal / unknown mod / missing assets.
    expect(await svc2.readAsset('test-mod', '../mods.json')).toBeNull();
    expect(await svc2.readAsset('test-mod', 'missing.css')).toBeNull();
    expect(await svc2.readAsset('ghost', 'a.css')).toBeNull();
    // Builtin: audio assets resolve, other paths don't.
    expect(await svc2.readAsset('gx-neon', 'audio/click.wav')).toMatch(/^data:audio\/wav;base64,/);
    expect(await svc2.readAsset('gx-neon', 'wallpaper.png')).toBeNull();
  });

  it('activates mods through settings and uninstalls cleanly', async () => {
    const ctx = makeCtx();
    const svc = new ModsService(ctx, { modsDir, assetsDir: ASSETS_DIR });
    await svc.init();
    const file = writeZipFile('good.fmod', goodEntries());
    await svc.installFile(file);

    await svc.activate('test-mod');
    expect(ctx.settings.get().activeModId).toBe('test-mod');
    expect(svc.activeMod()?.manifest.id).toBe('test-mod');
    await expect(svc.activate('does-not-exist')).rejects.toThrow();

    // Active mod sound override.
    const soundPath = svc.resolveSound('click');
    expect(soundPath).toBe(path.resolve(modsDir, 'test-mod', 'sounds', 'click.wav'));

    await svc.activate('gx-neon');
    expect(ctx.settings.get().activeModId).toBe('gx-neon');
    expect(svc.activeMod()?.manifest.id).toBe('gx-neon');
    // Builtin active mod → bundled asset fallback.
    expect(svc.resolveSound('click')).toBe(path.join(ASSETS_DIR, 'audio', 'click.wav'));
    expect(svc.resolveSound('nope')).toBeNull();

    // Uninstall active mod clears activeModId and removes the dir.
    await svc.activate('test-mod');
    await svc.uninstall('test-mod');
    expect(svc.list().map((m) => m.manifest.id)).toEqual(['feverdream-default', 'gx-neon', 'paper-light']);
    expect(fs.existsSync(path.join(modsDir, 'test-mod'))).toBe(false);
    expect(ctx.settings.get().activeModId).toBeNull();
    // Builtins cannot be uninstalled.
    await svc.uninstall('gx-neon');
    expect(svc.list()).toHaveLength(3);
  });

  it('rejects invalid mods: missing manifest, traversal, scripts, bad theme, bad id, builtin collision, oversized', async () => {
    const ctx = makeCtx();
    const svc = new ModsService(ctx, { modsDir, assetsDir: ASSETS_DIR });
    await svc.init();

    // Missing manifest.
    const noManifest = writeZipFile('no-manifest.zip', { 'theme.css': 'body{}' });
    expect((await svc.installFile(noManifest))?.ok).toBe(false);

    // Path traversal. AdmZip sanitizes names on write, so patch the raw ZIP
    // bytes to craft a real `../evil.txt` entry name in both headers.
    const traversal = new AdmZip();
    traversal.addFile('manifest.json', Buffer.from(JSON.stringify(validManifest({ wallpaper: undefined }))));
    traversal.addFile('xx/evil.txt', Buffer.from('nope'));
    const rawZip = traversal.toBuffer();
    const needle = Buffer.from('xx/evil.txt');
    const replacement = Buffer.from('../evil.txt');
    let cursor = 0;
    let patches = 0;
    while (true) {
      const idx = rawZip.indexOf(needle, cursor);
      if (idx < 0) break;
      replacement.copy(rawZip, idx);
      cursor = idx + replacement.length;
      patches++;
    }
    expect(patches).toBeGreaterThan(0);
    const traversalFile = path.join(tmp, 'traversal.fmod');
    fs.writeFileSync(traversalFile, rawZip);
    const travRes = await svc.installFile(traversalFile);
    expect(travRes?.ok).toBe(false);
    expect(travRes?.error).toMatch(/traversal/i);
    expect(fs.existsSync(path.join(tmp, '..', 'evil.txt'))).toBe(false);

    // Absolute path entry (raw-byte patch, same technique as traversal).
    const absZip = new AdmZip();
    absZip.addFile('manifest.json', Buffer.from(JSON.stringify(validManifest({ wallpaper: undefined }))));
    absZip.addFile('xx/evil.txt', Buffer.from('nope'));
    const absRaw = absZip.toBuffer();
    const absNeedle = Buffer.from('xx/evil.txt');
    const absRepl = Buffer.from('/xx/evil.txt'); // equal length to the needle
    let c2 = 0;
    while (true) { const i = absRaw.indexOf(absNeedle, c2); if (i < 0) break; absRepl.copy(absRaw, i); c2 = i + absRepl.length; }
    const absFile = path.join(tmp, 'absolute.fmod');
    fs.writeFileSync(absFile, absRaw);
    const absRes = await svc.installFile(absFile);
    // AdmZip refuses to parse absolute entry names, so this is rejected at
    // archive-read time rather than by the absolute-path check — still rejected.
    expect(absRes?.ok).toBe(false);

    // Nested traversal: sub/../../evil (segment check, not just prefix).
    // AdmZip sanitizes names on write, so patch raw bytes equal-length:
    // 'sub/ok/evil.txt' (15) -> 'sub/../../evil.txt' is longer, so instead
    // patch 'aa/bb/evil.txt' (14) -> '../bb/evil.txt' (14).
    const nestedZip = new AdmZip();
    nestedZip.addFile('manifest.json', Buffer.from(JSON.stringify(validManifest({ wallpaper: undefined }))));
    nestedZip.addFile('aa/bb/evil.txt', Buffer.from('nope'));
    const nestedRaw = nestedZip.toBuffer();
    const nNeedle = Buffer.from('aa/bb/evil.txt');
    const nRepl = Buffer.from('../bb/evil.txt');
    let c3 = 0;
    while (true) { const i = nestedRaw.indexOf(nNeedle, c3); if (i < 0) break; nRepl.copy(nestedRaw, i); c3 = i + nRepl.length; }
    const nestedFile = path.join(tmp, 'nested.fmod');
    fs.writeFileSync(nestedFile, nestedRaw);
    const nestedRes = await svc.installFile(nestedFile);
    expect(nestedRes?.ok).toBe(false);
    expect(nestedRes?.error).toMatch(/traversal/i);

    // Disallowed script file.
    const scriptFile = writeZipFile('script.fmod', { ...goodEntries(), 'evil.js': 'alert(1)' });
    const scriptRes = await svc.installFile(scriptFile);
    expect(scriptRes?.ok).toBe(false);
    expect(scriptRes?.error).toMatch(/not allowed/i);

    // Script inside CSS.
    const scriptCss = writeZipFile('script-css.fmod', {
      ...goodEntries(),
      'theme.css': '.x { background: url("javascript:alert(1)"); }',
    });
    expect((await svc.installFile(scriptCss))?.ok).toBe(false);

    // Bad theme injection (value with `;}`).
    const badTheme = writeZipFile('bad-theme.fmod', {
      ...goodEntries(),
      'manifest.json': JSON.stringify(validManifest({ theme: { '--fd-accent': 'red;} body{display:none' } })),
    });
    const themeRes = await svc.installFile(badTheme);
    expect(themeRes?.ok).toBe(false);
    expect(themeRes?.error).toMatch(/unsafe/i);

    // Theme key must be --fd-*.
    const badKey = writeZipFile('bad-key.fmod', {
      ...goodEntries(),
      'manifest.json': JSON.stringify(validManifest({ theme: { 'background': 'red' } })),
    });
    expect((await svc.installFile(badKey))?.ok).toBe(false);

    // Bad id.
    const badId = writeZipFile('bad-id.fmod', {
      ...goodEntries(),
      'manifest.json': JSON.stringify(validManifest({ id: 'Bad_ID!' })),
    });
    expect((await svc.installFile(badId))?.ok).toBe(false);

    // Builtin collision.
    const collision = writeZipFile('collision.fmod', {
      ...goodEntries(),
      'manifest.json': JSON.stringify(validManifest({ id: 'gx-neon' })),
    });
    expect((await svc.installFile(collision))?.ok).toBe(false);

    // Wrong schemaVersion.
    const schema = writeZipFile('schema.fmod', {
      ...goodEntries(),
      'manifest.json': JSON.stringify(validManifest({ schemaVersion: 2 })),
    });
    expect((await svc.installFile(schema))?.ok).toBe(false);

    // Missing referenced file.
    const missingRef = writeZipFile('missing-ref.fmod', {
      ...goodEntries(),
      'manifest.json': JSON.stringify(validManifest({ wallpaper: 'nope.png' })),
    });
    expect((await svc.installFile(missingRef))?.ok).toBe(false);

    // Oversized uncompressed payload (> 15 MB).
    const big = Buffer.alloc(16 * 1024 * 1024, 0x41);
    const bigFile = writeZipFile('big.fmod', { ...goodEntries(), 'sounds/big.wav': big });
    const bigRes = await svc.installFile(bigFile);
    expect(bigRes?.ok).toBe(false);
    expect(bigRes?.error).toMatch(/15 MB/);

    // Nothing installed from any of the failures.
    expect(svc.list()).toHaveLength(3);
    // Missing file path.
    expect((await svc.installFile(path.join(tmp, 'missing.fmod')))?.ok).toBe(false);
  });

  it('exports a mod as .fmod and re-installs it', async () => {
    const ctx = makeCtx();
    const svc = new ModsService(ctx, { modsDir, assetsDir: ASSETS_DIR });
    await svc.init();
    const file = writeZipFile('good.fmod', goodEntries());
    await svc.installFile(file);

    const outPath = path.join(tmp, 'exported', 'test-mod.fmod');
    const exported = await svc.exportMod('test-mod', outPath);
    expect(exported).toBe(outPath);
    expect(fs.existsSync(outPath)).toBe(true);

    const zip = new AdmZip(outPath);
    const names = zip.getEntries().map((e) => e.entryName);
    expect(names).toContain('manifest.json');
    expect(names).toContain('theme.css');
    expect(names).toContain('sounds/click.wav');

    // Uninstall then re-install from the export.
    await svc.uninstall('test-mod');
    const again = await svc.installFile(outPath);
    expect(again?.ok).toBe(true);
    expect(again?.mod?.manifest.id).toBe('test-mod');

    // Export builtin: manifest only.
    const builtinOut = path.join(tmp, 'gx-neon.fmod');
    expect(await svc.exportMod('gx-neon', builtinOut)).toBe(builtinOut);
    const builtinZip = new AdmZip(builtinOut);
    expect(builtinZip.getEntries().map((e) => e.entryName)).toEqual(['manifest.json']);
    // Export unknown mod → null.
    expect(await svc.exportMod('ghost', path.join(tmp, 'ghost.fmod'))).toBeNull();
  });

  it('rejects non-https URLs and failed downloads', async () => {
    const ctx = makeCtx();
    const svc = new ModsService(ctx, { modsDir, assetsDir: ASSETS_DIR });
    await svc.init();
    expect((await svc.installUrl('http://example.com/mod.fmod')).ok).toBe(false);
    expect((await svc.installUrl('not a url')).ok).toBe(false);
    // SSRF: loopback / private / link-local / metadata hosts never fetch.
    for (const u of [
      'https://localhost/mod.fmod', 'https://127.0.0.1/mod.fmod', 'https://[::1]/mod.fmod',
      'https://10.0.0.5/mod.fmod', 'https://192.168.1.1/mod.fmod', 'https://172.16.0.9/mod.fmod',
      'https://169.254.169.254/latest/meta-data/', 'https://printer.local/mod.fmod',
      'https://localhost./mod.fmod', 'https://printer.local./mod.fmod',
    ]) {
      const res = await svc.installUrl(u);
      expect(res.ok).toBe(false);
      expect(res.error).toMatch(/public host/);
    }
    const origFetch = globalThis.fetch;
    try {
      globalThis.fetch = vi.fn(async () => new Response('nope', { status: 404 })) as unknown as typeof fetch;
      const res = await svc.installUrl('https://example.com/mod.fmod');
      expect(res.ok).toBe(false);
      expect(res.error).toMatch(/404/);
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
