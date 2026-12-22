import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { ModsService } from '../src/main/mods';
import type { AppContext } from '../src/main/contracts';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

function mk(): { dir: string; zip: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-mods-'));
  dirs.push(dir);
  return { dir, zip: path.join(dir, 'mod.fmod') };
}

function manifest(id = 'my-mod', extra: Record<string, unknown> = {}) {
  return { id, name: 'My Mod', version: '1.0.0', author: 'tester', schemaVersion: 1, ...extra };
}

function buildZip(target: string, files: Record<string, string>) {
  const zip = new AdmZip();
  for (const [name, data] of Object.entries(files)) zip.addFile(name, Buffer.from(data, 'utf8'));
  zip.writeZip(target);
}

function service(dir: string) {
  return new ModsService({} as unknown as AppContext, {
    modsDir: path.join(dir, 'mods'),
    assetsDir: path.join(dir, 'assets'),
  });
}

describe('ModsService install sequences (real zip input -> state)', () => {
  it('valid mod installs, reinstall replaces (no duplicate), restart reloads index', async () => {
    const { dir, zip } = mk();
    buildZip(zip, {
      'manifest.json': JSON.stringify(manifest()),
      'theme.css': '--fd-bg: #112233;\n',
    });
    const svc = service(dir);
    expect((await svc.installFile(zip))?.ok).toBe(true);
    expect((await svc.installFile(zip))?.ok).toBe(true);
    const listed = svc.list().filter((m) => m.manifest.id === 'my-mod');
    expect(listed).toHaveLength(1);
    expect(fs.existsSync(path.join(dir, 'mods', 'my-mod', 'theme.css'))).toBe(true);
    const reopened = service(dir);
    expect(reopened.list().filter((m) => m.manifest.id === 'my-mod')).toHaveLength(1);
  });

  it('script-like CSS and missing manifest are rejected and leave no install', async () => {
    const { dir, zip } = mk();
    buildZip(zip, {
      'manifest.json': JSON.stringify(manifest()),
      'theme.css': 'body { background: url(javascript:alert(1)); }\n',
    });
    const bad = await service(dir).installFile(zip);
    expect(bad?.ok).toBe(false);
    expect(bad?.error).toMatch(/script-like/);
    buildZip(zip, { 'theme.css': '/* ok */\n' });
    expect((await service(dir).installFile(zip))?.error).toMatch(/manifest\.json is missing/);
    expect(service(dir).list().filter((m) => m.manifest.id === 'my-mod')).toHaveLength(0);
  });

  it('bad manifests rejected: short id, bad version, wrong schemaVersion', async () => {
    const { dir, zip } = mk();
    for (const [id, version, schemaVersion] of [
      ['a', '1.0.0', 1],
      ['ok-id', '1.0', 1],
      ['ok-id', '1.0.0', 2],
    ] as const) {
      buildZip(zip, { 'manifest.json': JSON.stringify(manifest(id, { version, schemaVersion })) });
      expect((await service(dir).installFile(zip))?.ok, `${id}/${version}/${schemaVersion}`).toBe(false);
    }
    expect(service(dir).list().filter((m) => m.manifest.id.startsWith('ok-id'))).toHaveLength(0);
  });

  it('uninstall of traversal id is a no-op and does not throw', async () => {
    const { dir } = mk();
    await service(dir).uninstall('../../etc/passwd');
    await service(dir).uninstall('..');
    // Only built-ins present; no installed mods, no throw.
    expect(service(dir).list().filter((m) => m.source !== 'builtin')).toHaveLength(0);
  });
});
