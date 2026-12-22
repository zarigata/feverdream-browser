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

function openSettings(contents: string | null) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-set-'));
  dirs.push(dir);
  const file = path.join(dir, 'settings.json');
  if (contents !== null) fs.writeFileSync(file, contents);
  return { dir, file, svc: new SettingsServiceImpl(file) };
}

describe('SettingsServiceImpl corrupt disk state on restart', () => {
  it('missing file yields defaults', () => {
    const { svc } = openSettings(null);
    expect(svc.get().themeId).toBe(DEFAULT_SETTINGS.themeId);
    expect(svc.get().sidebarWidth).toBe(DEFAULT_SETTINGS.sidebarWidth);
  });

  it('garbage JSON yields defaults without throwing', () => {
    const { svc } = openSettings('{ this is not json !!!');
    expect(() => svc.get()).not.toThrow();
    expect(svc.get().startupMode).toBe(DEFAULT_SETTINGS.startupMode);
  });

  it('non-object JSON (array, string, number) yields defaults', () => {
    for (const contents of ['[]', '"hello"', '42', 'null']) {
      const { svc } = openSettings(contents);
      expect(svc.get().density).toBe(DEFAULT_SETTINGS.density);
      expect(svc.get().searchEngineId).toBe(DEFAULT_SETTINGS.searchEngineId);
    }
  });

  it('out-of-range numerics clamp; non-numeric fall back to defaults', () => {
    const { svc } = openSettings(JSON.stringify({
      sidebarWidth: 9999,
      soundVolume: -0.5,
      autoSleepMinutes: 99999.7,
      syncIntervalMinutes: -3,
      vaultAutoLockMinutes: 12.9,
      backgroundMusicVolume: 'loud',
      sidebarWidth2: 'ignored',
    }));
    const s = svc.get();
    expect(s.sidebarWidth).toBe(80);
    expect(s.soundVolume).toBe(0);
    expect(s.autoSleepMinutes).toBe(1440);
    expect(s.syncIntervalMinutes).toBe(0);
    expect(s.vaultAutoLockMinutes).toBe(12);
    expect(s.backgroundMusicVolume).toBe(DEFAULT_SETTINGS.backgroundMusicVolume);
    expect((s as Record<string, unknown>).sidebarWidth2).toBeUndefined();
  });

  it('hostile page URLs fall back; safe ones survive; legacy themes map', () => {
    const { svc } = openSettings(JSON.stringify({
      homepage: 'file:///etc/passwd',
      newTabUrl: 'javascript:alert(1)',
      themeId: 'gx-neon',
      accentColor: '#ff5d8f',
      startupMode: 'homepage',
      customSearchUrl: 'ftp://search.example/%s',
    }));
    const s = svc.get();
    expect(s.homepage).toBe(DEFAULT_SETTINGS.homepage);
    expect(s.newTabUrl).toBe(DEFAULT_SETTINGS.newTabUrl);
    expect(s.themeId).toBe('midnight-studio');
    // Legacy theme + brand rose accent clears the accent.
    expect(s.accentColor).toBe('');
    expect(s.startupMode).toBe('homepage');
    expect(s.customSearchUrl).toBe(DEFAULT_SETTINGS.customSearchUrl);
  });

  it('unknown enum values fall back; unknown keys are dropped', () => {
    const { svc } = openSettings(JSON.stringify({
      density: 'ultra-wide',
      defaultShieldLevel: 'nuclear',
      searchEngineId: 'ask-jeeves',
      evilKey: 'pwned',
    }));
    const s = svc.get();
    expect(s.density).toBe(DEFAULT_SETTINGS.density);
    expect(s.defaultShieldLevel).toBe(DEFAULT_SETTINGS.defaultShieldLevel);
    expect(s.searchEngineId).toBe(DEFAULT_SETTINGS.searchEngineId);
    expect((s as Record<string, unknown>).evilKey).toBeUndefined();
  });

  it('set() then restart persists normalized values', () => {
    const { file } = openSettings(null);
    const svc1 = new SettingsServiceImpl(file);
    svc1.set({ sidebarWidth: 999, density: 'compact', themeId: 'paper-light' });
    const svc2 = new SettingsServiceImpl(file);
    expect(svc2.get().sidebarWidth).toBe(80);
    expect(svc2.get().density).toBe('compact');
    expect(svc2.get().themeId).toBe('paper-editorial');
  });

  it('reset() restores defaults and persists them', () => {
    const { file } = openSettings(null);
    const svc1 = new SettingsServiceImpl(file);
    svc1.set({ density: 'compact' });
    expect(svc1.reset().density).toBe(DEFAULT_SETTINGS.density);
    const svc2 = new SettingsServiceImpl(file);
    expect(svc2.get().density).toBe(DEFAULT_SETTINGS.density);
  });
});
