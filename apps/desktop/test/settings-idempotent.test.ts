import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SettingsServiceImpl } from '../src/main/settings';

describe('settings normalization idempotency', () => {
  it('normalizing an already-normalized settings object is a no-op', () => {
    const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-idem-')), 'settings.json');
    const s = new SettingsServiceImpl(f);
    s.set({
      themeId: 'paper-light', // legacy alias
      accentColor: '#FF5D8F', // legacy brand rose
      density: 'bogus' as never,
      sidebarWidth: 999,
      soundVolume: -3,
      customCss: 'x'.repeat(200_000),
      homepage: 'javascript:alert(1)',
      dohProvider: 'http://127.0.0.1/dns-query',
    });
    const once = s.get();
    const twice = new SettingsServiceImpl(f).get();
    expect(twice).toEqual(once);
    expect(once.themeId).toBe('paper-editorial');
    expect(once.density).toBe('comfortable');
    expect(once.customCss.length).toBeLessThanOrEqual(100_000);
  });
});
