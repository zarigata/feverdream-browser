import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SettingsServiceImpl } from '../src/main/settings';
import { DEFAULT_SETTINGS } from '../src/shared/defaults';

const dirs: string[] = [];
function freshPath() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-set-'));
  dirs.push(dir);
  return path.join(dir, 'settings.json');
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

describe('SettingsService restart / corrupt / defaults', () => {
  it('missing file loads defaults', () => {
    expect(new SettingsServiceImpl(freshPath()).get()).toEqual(DEFAULT_SETTINGS);
  });

  it('corrupt JSON and non-object JSON fall back to defaults', () => {
    for (const bad of ['{not json', '[1,2]', '"x"', '42', 'null']) {
      const p = freshPath();
      fs.writeFileSync(p, bad, 'utf8');
      expect(new SettingsServiceImpl(p).get(), bad).toEqual(DEFAULT_SETTINGS);
    }
  });

  it('legacy theme ids migrate; unknown theme ids fall back to default', () => {
    const p1 = freshPath();
    fs.writeFileSync(p1, JSON.stringify({ themeId: 'midnight' }), 'utf8');
    expect(new SettingsServiceImpl(p1).get().themeId).toBe('midnight-studio');
    const p2 = freshPath();
    fs.writeFileSync(p2, JSON.stringify({ themeId: 'nope-not-a-theme' }), 'utf8');
    expect(new SettingsServiceImpl(p2).get().themeId).toBe(DEFAULT_SETTINGS.themeId);
  });

  it('hostile set() patch is sanitized and persists through restart', () => {
    const p = freshPath();
    const svc = new SettingsServiceImpl(p);
    const next = svc.set({
      homepage: 'file:///etc/passwd',
      newTabUrl: 'javascript:alert(1)',
      sidebarWidth: 999,
      soundVolume: 2,
      autoSleepMinutes: -5,
      themeId: 'solarized-dark',
      customCss: 'x'.repeat(100_001),
      // @ts-expect-error unknown key must be dropped
      injectedKey: 'evil',
    } as never);
    expect(next.homepage).toBe(DEFAULT_SETTINGS.homepage);
    expect(next.newTabUrl).toBe(DEFAULT_SETTINGS.newTabUrl);
    expect(next.sidebarWidth).toBe(80);
    expect(next.soundVolume).toBe(1);
    expect(next.autoSleepMinutes).toBe(0);
    expect(next.themeId).toBe('solarized-dark');
    expect(next.customCss).toHaveLength(100_000);
    expect((next as Record<string, unknown>).injectedKey).toBeUndefined();

    const restarted = new SettingsServiceImpl(p);
    expect(restarted.get()).toEqual(next);
  });

  it('negative/zero boundary clamps: sidebarWidth 43 -> 44, soundVolume -1 -> 0', () => {
    const svc = new SettingsServiceImpl(freshPath());
    expect(svc.set({ sidebarWidth: 43 }).sidebarWidth).toBe(44);
    expect(svc.set({ sidebarWidth: 44 }).sidebarWidth).toBe(44);
    expect(svc.set({ sidebarWidth: 45 }).sidebarWidth).toBe(45);
    expect(svc.set({ soundVolume: -1 }).soundVolume).toBe(0);
    expect(svc.set({ soundVolume: 0 }).soundVolume).toBe(0);
    expect(svc.set({ soundVolume: 0.5 }).soundVolume).toBe(0.5);
    expect(svc.set({ autoSleepMinutes: 1440.9 }).autoSleepMinutes).toBe(1440);
  });

  it('seeded: split patches converge with the combined patch', () => {
    // Fixed-seed LCG (99) picks values for a set of keys; applying the
    // patch in two halves must yield the same settings as one combined set.
    let state = 99n;
    const next = (): number => {
      state = (state * 6364136223846793005n + 1442695040888963407n) & ((1n << 64n) - 1n);
      return Number(state >> 33n) % 1000;
    };
    const themes = ['midnight-studio', 'solarized-dark', 'nord-frost', 'bogus-theme'];
    const patch: Record<string, unknown> = {
      sidebarWidth: next() % 200,
      soundVolume: next() % 300 / 100,
      autoSleepMinutes: next() % 2000 - 100,
      themeId: themes[next() % themes.length]!,
      homepage: 'https://example.com/',
      newTabUrl: 'feverdream://settings',
      customCss: 'x'.repeat(next() % 200),
    };
    const combined = new SettingsServiceImpl(freshPath()).set(patch as never);
    const split = new SettingsServiceImpl(freshPath());
    split.set(Object.fromEntries(Object.entries(patch).slice(0, 3)) as never);
    const halves = split.set(Object.fromEntries(Object.entries(patch).slice(3)) as never);
    expect(halves).toEqual(combined);
  });

  it('reset() restores defaults and persists them', () => {
    const p = freshPath();
    const svc = new SettingsServiceImpl(p);
    svc.set({ themeId: 'nord-frost', sidebarWidth: 60 });
    expect(svc.reset()).toEqual(DEFAULT_SETTINGS);
    expect(new SettingsServiceImpl(p).get()).toEqual(DEFAULT_SETTINGS);
  });
});
