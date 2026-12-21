import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SettingsServiceImpl } from '../src/main/settings';
import { DEFAULT_SETTINGS } from '../src/shared/defaults';

let tmp = '';
let file = '';
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-set-corrupt-')); file = path.join(tmp, 'settings.json'); });
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

const seeds: [string, string][] = [
  ['truncated JSON', '{"themeId":"midnight-studio","searchEngi'],
  ['array root', '["midnight-studio"]'],
  ['string root', '"midnight-studio"'],
  ['null root', 'null'],
  ['empty file', ''],
];

describe('SettingsServiceImpl corrupt-restart recovery', () => {
  it.each(seeds)('%s falls back to safe defaults and accepts write-back', (_label, content) => {
    fs.writeFileSync(file, content);
    const got = new SettingsServiceImpl(file).get();
    expect(got.themeId).toBe(DEFAULT_SETTINGS.themeId);
    expect(got.homepage).toBe(DEFAULT_SETTINGS.homepage);
    new SettingsServiceImpl(file).set({ themeId: 'paper-editorial' });
    expect(new SettingsServiceImpl(file).get().themeId).toBe('paper-editorial');
  });

  it('hostile values are clamped/sanitized, never crash', () => {
    fs.writeFileSync(file, JSON.stringify({
      themeId: 'hacked', density: 'huge', startupMode: 'evil',
      homepage: 'javascript:alert(1)', newTabUrl: 'file:///etc/passwd',
      autoSleepMinutes: -5, sidebarWidth: 99999, soundVolume: 42,
    }));
    const got = new SettingsServiceImpl(file).get();
    expect(['compact', 'comfortable', 'spacious']).toContain(got.density);
    expect(['newtab', 'restore', 'continue', 'homepage']).toContain(got.startupMode);
    expect(got.homepage).not.toMatch(/^(javascript|file|data):/i);
    expect(got.newTabUrl).not.toMatch(/^(javascript|file|data):/i);
    expect(got.autoSleepMinutes).toBeGreaterThanOrEqual(0);
    expect(got.sidebarWidth).toBeLessThanOrEqual(400);
    expect(got.soundVolume).toBeLessThanOrEqual(1);
    expect(typeof got.themeId).toBe('string'); // unknown ids preserved; renderer falls back
  });

  it('oversized customCss is truncated to 100k chars', () => {
    fs.writeFileSync(file, JSON.stringify({ customCss: '/*' + 'x'.repeat(200_000) + '*/' }));
    expect(new SettingsServiceImpl(file).get().customCss.length).toBe(100_000);
  });

  it('valid partial settings merge over defaults', () => {
    fs.writeFileSync(file, JSON.stringify({ themeId: 'paper-editorial', density: 'compact', homepage: 'https://example.com/' }));
    const got = new SettingsServiceImpl(file).get();
    expect(got.themeId).toBe('paper-editorial');
    expect(got.density).toBe('compact');
    expect(got.homepage).toBe('https://example.com/');
    expect(got.startupMode).toBe(DEFAULT_SETTINGS.startupMode);
  });
});
