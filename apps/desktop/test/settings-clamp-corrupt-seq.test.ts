import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SettingsServiceImpl } from '../src/main/settings';
import { DEFAULT_SETTINGS } from '../src/shared/defaults';

const dirs: string[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_700_000_000_000);
});

afterEach(() => {
  vi.useRealTimers();
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

function openService() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-set-'));
  dirs.push(dir);
  const p = path.join(dir, 'settings.json');
  return { dir, p, svc: new SettingsServiceImpl(p) };
}

describe('SettingsServiceImpl clamp boundaries (-1, 0, +1, max, max+1)', () => {
  it('sidebarWidth clamps to [44, 80]', () => {
    const { svc } = openService();
    expect(svc.set({ sidebarWidth: -1 }).sidebarWidth).toBe(44);
    expect(svc.set({ sidebarWidth: 43 }).sidebarWidth).toBe(44);
    expect(svc.set({ sidebarWidth: 44 }).sidebarWidth).toBe(44);
    expect(svc.set({ sidebarWidth: 45 }).sidebarWidth).toBe(45);
    expect(svc.set({ sidebarWidth: 80 }).sidebarWidth).toBe(80);
    expect(svc.set({ sidebarWidth: 81 }).sidebarWidth).toBe(80);
    expect(svc.set({ sidebarWidth: 10000 }).sidebarWidth).toBe(80);
  });

  it('soundVolume clamps to [0, 1]; non-numbers fall back to default', () => {
    const { svc } = openService();
    expect(svc.set({ soundVolume: -1 }).soundVolume).toBe(0);
    expect(svc.set({ soundVolume: 0 }).soundVolume).toBe(0);
    expect(svc.set({ soundVolume: 0.5 }).soundVolume).toBe(0.5);
    expect(svc.set({ soundVolume: 1 }).soundVolume).toBe(1);
    expect(svc.set({ soundVolume: 2 }).soundVolume).toBe(1);
    expect(svc.set({ soundVolume: Number.NaN }).soundVolume).toBe(DEFAULT_SETTINGS.soundVolume);
    expect(svc.set({ soundVolume: Infinity }).soundVolume).toBe(DEFAULT_SETTINGS.soundVolume);
    expect(svc.set({ soundVolume: 'loud' as never }).soundVolume).toBe(DEFAULT_SETTINGS.soundVolume);
  });

  it('integer clamps floor fractions and cap at 1440', () => {
    const { svc } = openService();
    expect(svc.set({ autoSleepMinutes: -1 }).autoSleepMinutes).toBe(0);
    expect(svc.set({ autoSleepMinutes: 1.9 }).autoSleepMinutes).toBe(1);
    expect(svc.set({ autoSleepMinutes: 1440 }).autoSleepMinutes).toBe(1440);
    expect(svc.set({ autoSleepMinutes: 1441 }).autoSleepMinutes).toBe(1440);
  });

  it('customCss is truncated to 100_000 chars', () => {
    const { svc } = openService();
    expect(svc.set({ customCss: 'a'.repeat(100_001) }).customCss.length).toBe(100_000);
    expect(svc.set({ customCss: 'a'.repeat(99_999) }).customCss.length).toBe(99_999);
  });
});

describe('SettingsServiceImpl URL and enum guards', () => {
  it('safePageUrl rejects script/data/file schemes, keeps feverdream/about', () => {
    const { svc } = openService();
    const fallback = DEFAULT_SETTINGS.homepage;
    expect(svc.set({ homepage: 'javascript:alert(1)' }).homepage).toBe(fallback);
    expect(svc.set({ homepage: 'data:text/html,x' }).homepage).toBe(fallback);
    expect(svc.set({ homepage: 'file:///etc/passwd' }).homepage).toBe(fallback);
    expect(svc.set({ homepage: 'feverdream://settings' }).homepage).toBe('feverdream://settings');
    expect(svc.set({ homepage: 'about:blank' }).homepage).toBe('about:blank');
    expect(svc.set({ homepage: 'https://example.com/' }).homepage).toBe('https://example.com/');
    expect(svc.set({ homepage: '   ' }).homepage).toBe(fallback);
  });

  it('enums reject unknown values; legacy themes map and clear rose accent', () => {
    const { svc } = openService();
    expect(svc.set({ density: 'huge' as never }).density).toBe(DEFAULT_SETTINGS.density);
    expect(svc.set({ themeId: 'midnight' as never }).themeId).toBe('midnight-studio');
    expect(svc.set({ themeId: 'midnight' as never, accentColor: '#FF5D8F' }).accentColor).toBe('');
    expect(svc.set({ themeId: 'nord-frost' as never, accentColor: '#00ff00' }).accentColor).toBe('#00ff00');
    expect(svc.set({ themeId: 'nord-frost' as never, accentColor: 'red' }).accentColor).toBe('');
    expect(svc.set({ themeId: 'unknown-theme' as never }).themeId).toBe(DEFAULT_SETTINGS.themeId);
  });
});

describe('SettingsServiceImpl persistence and corrupt restarts', () => {
  it('set persists across service restart; reset restores defaults', () => {
    const { p, svc } = openService();
    svc.set({ density: 'compact', soundVolume: 0.25, homepage: 'feverdream://newtab' });
    const svc2 = new SettingsServiceImpl(p);
    expect(svc2.get()).toMatchObject({ density: 'compact', soundVolume: 0.25, homepage: 'feverdream://newtab' });
    expect(svc2.reset()).toEqual(DEFAULT_SETTINGS);
    expect(new SettingsServiceImpl(p).get()).toEqual(DEFAULT_SETTINGS);
  });

  it('corrupt settings file falls back to defaults, dropping unknown keys', () => {
    const { p } = openService();
    fs.writeFileSync(p, '{not json', 'utf8');
    expect(new SettingsServiceImpl(p).get()).toEqual(DEFAULT_SETTINGS);
    fs.writeFileSync(p, JSON.stringify({ density: 'spacious', evilKey: 'x', sidebarWidth: 999 }), 'utf8');
    const got = new SettingsServiceImpl(p).get();
    expect(got.density).toBe('spacious');
    expect(got.sidebarWidth).toBe(80); // clamped on load
    expect((got as Record<string, unknown>).evilKey).toBeUndefined();
  });

  it('non-object settings file falls back to defaults', () => {
    const { p } = openService();
    fs.writeFileSync(p, '[1,2,3]', 'utf8');
    expect(new SettingsServiceImpl(p).get()).toEqual(DEFAULT_SETTINGS);
  });
});
