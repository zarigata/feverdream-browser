import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SettingsServiceImpl } from '../src/main/settings';
import { DEFAULT_SETTINGS } from '../src/shared/defaults';

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

describe('SettingsServiceImpl read-only restart vs hostile file', () => {
  it('get() normalizes in memory but does not rewrite the hostile file', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-settings-hostile-'));
    dirs.push(dir);
    const p = path.join(dir, 'settings.json');
    const hostile = JSON.stringify({ sidebarWidth: 9999, homepage: 'javascript:alert(1)' });
    fs.writeFileSync(p, hostile);

    const svc = new SettingsServiceImpl(p);
    const got = svc.get();
    // In-memory view is safe...
    expect(got.sidebarWidth).toBe(80);
    expect(got.homepage).toBe(DEFAULT_SETTINGS.homepage);
    // ...but the on-disk file is untouched by a read-only restart.
    expect(fs.readFileSync(p, 'utf8')).toBe(hostile);
  });

  it('first set() persists the fully normalized state, sanitizing the file', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-settings-hostile-'));
    dirs.push(dir);
    const p = path.join(dir, 'settings.json');
    fs.writeFileSync(p, JSON.stringify({ sidebarWidth: 9999, homepage: 'javascript:alert(1)' }));

    const svc = new SettingsServiceImpl(p);
    svc.set({ soundVolume: 0.5 });
    const onDisk = JSON.parse(fs.readFileSync(p, 'utf8'));
    expect(onDisk.sidebarWidth).toBe(80);
    expect(onDisk.homepage).toBe(DEFAULT_SETTINGS.homepage);
    expect(onDisk.soundVolume).toBe(0.5);
  });
});
