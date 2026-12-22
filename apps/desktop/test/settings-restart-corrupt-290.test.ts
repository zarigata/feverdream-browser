import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SettingsServiceImpl } from '../src/main/settings';
import { DEFAULT_SETTINGS } from '../src/shared/defaults';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-set290-')); dirs.push(dir);
  return path.join(dir, 'settings.json');
}

describe('Settings restart/corrupt/defaults 290', () => {
  it('fresh instance uses defaults; set persists across restart', () => {
    const file = fixture();
    const s1 = new SettingsServiceImpl(file);
    expect(s1.get()).toEqual(DEFAULT_SETTINGS);
    s1.set({ density: 'compact', soundVolume: 0.5 });
    const s2 = new SettingsServiceImpl(file);
    expect(s2.get().density).toBe('compact');
    expect(s2.get().soundVolume).toBe(0.5);
  });

  it('corrupt JSON -> defaults, no crash; orphan tmp reaped on load', () => {
    const file = fixture();
    fs.writeFileSync(file, '{ not json');
    fs.writeFileSync(`${file}.tmp-9999-1-abc`, 'orphan');
    const s = new SettingsServiceImpl(file);
    expect(s.get()).toEqual(DEFAULT_SETTINGS);
    expect(fs.existsSync(`${file}.tmp-9999-1-abc`)).toBe(false);
    s.set({ density: 'spacious' });
    expect(new SettingsServiceImpl(file).get().density).toBe('spacious');
  });

  it('array save -> defaults (not spread)', () => {
    const file = fixture();
    fs.writeFileSync(file, JSON.stringify(['x']));
    expect(new SettingsServiceImpl(file).get()).toEqual(DEFAULT_SETTINGS);
  });

  it('hostile homepage file:// rejected; clamps and legacy theme migration survive restart', () => {
    const file = fixture();
    const s = new SettingsServiceImpl(file);
    s.set({ homepage: 'file:///etc/passwd', sidebarWidth: 9999, themeId: 'midnight' });
    const r = new SettingsServiceImpl(file).get();
    expect(r.homepage).toBe(DEFAULT_SETTINGS.homepage);
    expect(r.sidebarWidth).toBe(80);
    expect(r.themeId).toBe('midnight-studio');
  });

  it('reset restores defaults and persists', () => {
    const file = fixture();
    const s = new SettingsServiceImpl(file);
    s.set({ density: 'compact' });
    s.reset();
    expect(new SettingsServiceImpl(file).get()).toEqual(DEFAULT_SETTINGS);
  });
});
