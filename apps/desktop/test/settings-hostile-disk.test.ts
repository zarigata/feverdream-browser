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

function freshDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-set-'));
  dirs.push(dir);
  return dir;
}

describe('SettingsService: hostile/corrupt disk, clamps, hostile URLs', () => {
  it('hostile URL fields fall back to defaults; https/feverdream survive', () => {
    const dir = freshDir();
    const svc = new SettingsServiceImpl(path.join(dir, 'settings.json'));
    const hostile = svc.set({
      homepage: 'file:///etc/passwd',
      newTabUrl: 'javascript:alert(1)',
      customSearchUrl: 'data:text/html,<script>',
    } as never);
    expect(hostile.homepage).toBe(DEFAULT_SETTINGS.homepage);
    expect(hostile.newTabUrl).toBe(DEFAULT_SETTINGS.newTabUrl);
    expect(hostile.customSearchUrl).toBe(DEFAULT_SETTINGS.customSearchUrl);
    const ok = svc.set({ homepage: 'https://example.com/', newTabUrl: 'feverdream://newtab' } as never);
    expect(ok.homepage).toBe('https://example.com/');
    expect(ok.newTabUrl).toBe('feverdream://newtab');
  });

  it('out-of-range and non-finite numbers clamp to documented bounds', () => {
    const dir = freshDir();
    const svc = new SettingsServiceImpl(path.join(dir, 'settings.json'));
    const next = svc.set({
      sidebarWidth: 9999,
      soundVolume: 2,
      autoSleepMinutes: -5,
      syncIntervalMinutes: 99999,
      vaultAutoLockMinutes: 1441.9,
    } as never);
    expect(next.sidebarWidth).toBe(80);
    expect(next.soundVolume).toBe(1);
    expect(next.autoSleepMinutes).toBe(0);
    expect(next.syncIntervalMinutes).toBe(1440);
    expect(next.vaultAutoLockMinutes).toBe(1440);
    expect(svc.set({ sidebarWidth: 0 } as never).sidebarWidth).toBe(44);
    expect(svc.set({ sidebarWidth: Number.NaN } as never).sidebarWidth).toBe(DEFAULT_SETTINGS.sidebarWidth);
  });

  it('corrupt disk (garbage / array / scalar) loads defaults, unknown keys stripped', () => {
    const dir = freshDir();
    const file = path.join(dir, 'settings.json');
    fs.writeFileSync(file, '{ nope');
    expect(new SettingsServiceImpl(file).get()).toEqual(DEFAULT_SETTINGS);
    fs.writeFileSync(file, JSON.stringify([1, 2, 3]));
    expect(new SettingsServiceImpl(file).get()).toEqual(DEFAULT_SETTINGS);
    fs.writeFileSync(file, JSON.stringify({ density: 'compact', hacker: true, themeId: 'paper-light' }));
    const s = new SettingsServiceImpl(file).get();
    expect(s.density).toBe('compact');
    expect(s.themeId).toBe('paper-editorial'); // legacy mapping
    expect('hacker' in s).toBe(false);
  });

  it('round-trips through restart and reset restores defaults', () => {
    const dir = freshDir();
    const file = path.join(dir, 'settings.json');
    const svc = new SettingsServiceImpl(file);
    svc.set({ density: 'spacious', httpsFirst: true } as never);
    const reopened = new SettingsServiceImpl(file);
    expect(reopened.get().density).toBe('spacious');
    expect(reopened.get().httpsFirst).toBe(true);
    expect(reopened.reset()).toEqual(DEFAULT_SETTINGS);
    expect(new SettingsServiceImpl(file).get()).toEqual(DEFAULT_SETTINGS);
  });

  it('customCss is bounded to 100k chars', () => {
    const dir = freshDir();
    const svc = new SettingsServiceImpl(path.join(dir, 'settings.json'));
    const next = svc.set({ customCss: 'x'.repeat(100_001) } as never);
    expect(next.customCss).toHaveLength(100_000);
  });
});
