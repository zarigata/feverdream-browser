import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SettingsServiceImpl } from '../src/main/settings';
import { resolveThemeId, THEMES } from '../src/renderer/lib/themes';

const LEGACY: Record<string, string> = {
  midnight: 'midnight-studio',
  'feverdream-default': 'midnight-studio',
  'gx-neon': 'midnight-studio',
  'neon-rift': 'midnight-studio',
  'paper-light': 'paper-editorial',
};

describe('theme alias seam: settings normalize -> renderer resolve', () => {
  it('every legacy alias persists as a canonical id that resolves in the registry', () => {
    for (const [alias, canonical] of Object.entries(LEGACY)) {
      const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-theme-')), 'settings.json');
      const s = new SettingsServiceImpl(f);
      expect(s.set({ themeId: alias }).themeId).toBe(canonical);
      expect(new SettingsServiceImpl(f).get().themeId).toBe(canonical);
      expect(resolveThemeId(canonical)).toBe(canonical);
      expect(THEMES.some((t) => t.id === canonical)).toBe(true);
    }
  });

  it('unknown theme ids fall back to the default in both layers', () => {
    const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-theme-')), 'settings.json');
    const s = new SettingsServiceImpl(f);
    expect(s.set({ themeId: 'neon-sunset' }).themeId).toBe('midnight-studio');
    expect(resolveThemeId('neon-sunset')).toBe('midnight-studio');
    expect(resolveThemeId(null)).toBe('midnight-studio');
  });
});
