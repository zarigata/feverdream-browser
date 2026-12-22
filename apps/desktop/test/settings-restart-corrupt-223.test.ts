import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SettingsServiceImpl } from '../src/main/settings';
import { DEFAULT_SETTINGS } from '../src/shared/defaults';

let dir: string; let file: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-set-')); file = path.join(dir, 'settings.json'); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const mk = () => new SettingsServiceImpl(file);

describe('SettingsService restart/corrupt', () => {
  it('persists valid set across restart (new instance)', () => {
    mk().set({ themeId: 'nord-frost', sidebarWidth: 80, autoSleepMinutes: 1440.9, homepage: 'https://example.com/' });
    const after = mk().get();
    expect(after.themeId).toBe('nord-frost');
    expect(after.sidebarWidth).toBe(80);
    expect(after.autoSleepMinutes).toBe(1440);
    expect(after.homepage).toBe('https://example.com/');
  });

  it('corrupt JSON / array / scalar fall back to defaults on restart', () => {
    fs.writeFileSync(file, '{not json');
    expect(mk().get()).toEqual(DEFAULT_SETTINGS);
    fs.writeFileSync(file, '["themeId"]');
    expect(mk().get()).toEqual(DEFAULT_SETTINGS);
    fs.writeFileSync(file, '"just a string"');
    expect(mk().get()).toEqual(DEFAULT_SETTINGS);
  });

  it('hostile fields normalized: file: homepage rejected, bad theme, bad accent, legacy theme + rose cleared', () => {
    fs.writeFileSync(file, JSON.stringify({ homepage: 'file:///etc/passwd', themeId: 'gx-neon', accentColor: '#FF5D8F', density: 'huge', sidebarWidth: 9999, soundVolume: 2, customSearchUrl: 'javascript:alert(1)' }));
    const s = mk().get();
    expect(s.homepage).toBe(DEFAULT_SETTINGS.homepage);
    expect(s.themeId).toBe('midnight-studio');
    expect(s.accentColor).toBe('');
    expect(s.density).toBe(DEFAULT_SETTINGS.density);
    expect(s.sidebarWidth).toBe(80);
    expect(s.soundVolume).toBe(1);
    expect(s.customSearchUrl).toBe(DEFAULT_SETTINGS.customSearchUrl);
  });

  it('unknown keys dropped; custom accent kept when theme is current', () => {
    mk().set({ accentColor: '#123abc', themeId: 'nord-frost' } as any);
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(raw.accentColor).toBe('#123abc');
    expect('evil' in raw).toBe(false);
    mk().set({ evil: 1 } as any);
    expect('evil' in JSON.parse(fs.readFileSync(file, 'utf8'))).toBe(false);
  });

  it('customCss capped at 100k on surrogate boundary', () => {
    const css = 'a'.repeat(99_999) + '\uD800' + 'b'.repeat(1_000);
    const s = mk().set({ customCss: css });
    expect(s.customCss.length).toBeLessThanOrEqual(100_000);
    expect(s.customCss.length).toBe(99_999); // lone high surrogate at cut dropped
    expect(s.customCss.charCodeAt(s.customCss.length - 1)).toBe(0x61); // 'a'
    expect(s.customCss).not.toMatch(/\uD800/);
  });

  it('reset returns defaults and persists; listener receives previous', () => {
    const svc = mk();
    svc.set({ themeId: 'nord-frost' });
    let seen: any = null;
    svc.subscribe((next, prev) => { seen = { next, prev }; });
    const reset = svc.reset();
    expect(reset.themeId).toBe(DEFAULT_SETTINGS.themeId);
    expect(seen.prev.themeId).toBe('nord-frost');
    expect(mk().get()).toEqual(DEFAULT_SETTINGS);
  });
});
