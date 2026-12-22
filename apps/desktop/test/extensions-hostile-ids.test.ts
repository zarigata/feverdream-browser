import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { ExtensionsService } from '../src/main/extensions';

let dir: string;
beforeEach(() => void (dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-exthost-'))));
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const HOSTILE = [
  '..', '../victim', 'local-../victim', 'local-a/../../victim', 'local-a\u0000', '/etc', 'C:\\Windows',
  'local-', 'local-A', `local-${'a'.repeat(41)}`, 'extensions.json', '.staging-local-a-1-2', 'local-a.old-1',
  'abcdefghijklmnopabcdefghijklmnoq', 'abcdefghijklmnopabcdefghijklmno', '',
];

describe('hostile ids through the service (IPC input path)', () => {
  it('remove / setEnabled / popupUrl never touch anything outside a valid installed id', async () => {
    const victim = path.join(dir, 'victim');
    fs.mkdirSync(victim);
    fs.writeFileSync(path.join(victim, 'keep.txt'), 'x');
    const svc = new ExtensionsService({ dir: path.join(dir, 'ext'), chromeVersion: '156.0.0.0', getSession: () => ({ extensions: { loadExtension: async () => ({ id: 'e' }), removeExtension: () => undefined } }) });
    await svc.init();
    const z = new AdmZip();
    z.addFile('manifest.json', Buffer.from(JSON.stringify({ manifest_version: 3, name: 'A', version: '1.0', action: { default_popup: 'p.html' } })));
    fs.writeFileSync(path.join(dir, 'a.zip'), z.toBuffer());
    expect((await svc.installFromFile(path.join(dir, 'a.zip'))).ok).toBe(true);
    const before = JSON.stringify(svc.list());
    const indexBefore = fs.readFileSync(path.join(dir, 'ext', 'extensions.json'), 'utf8');

    for (const id of HOSTILE) {
      await svc.remove(id);
      await svc.setEnabled(id, false);
      await svc.setEnabled(id, true);
      expect(svc.popupUrl(id), JSON.stringify(id)).toBeNull();
    }
    expect(fs.existsSync(path.join(victim, 'keep.txt'))).toBe(true);
    expect(fs.existsSync(path.join(dir, 'ext', 'extensions.json'))).toBe(true);
    expect(JSON.stringify(svc.list())).toBe(before);
    expect(fs.readFileSync(path.join(dir, 'ext', 'extensions.json'), 'utf8')).toBe(indexBefore);
    // The real one still works after the barrage.
    expect(svc.popupUrl('local-a')).toBe('chrome-extension://e/p.html');
    await svc.remove('local-a');
    expect(svc.list()).toEqual([]);
  });
});
