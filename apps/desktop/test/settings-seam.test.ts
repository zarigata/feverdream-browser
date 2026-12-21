import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SettingsServiceImpl } from '../src/main/settings';

describe('SettingsService unknown-key seam', () => {
  it('set() with a polluted patch persists only known, normalized fields', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-setseam-'));
    const p = path.join(dir, 'settings.json');
    const svc = new SettingsServiceImpl(p);
    svc.set({ density: 'spacious', themeId: 'bogus-theme', hacker: 'pwned', soundVolume: 99 } as never);
    const onDisk = JSON.parse(fs.readFileSync(p, 'utf8')) as Record<string, unknown>;
    expect(onDisk).not.toHaveProperty('hacker');
    expect(onDisk.density).toBe('spacious');
    expect(onDisk.themeId).toBe('midnight-studio');
    expect(onDisk.soundVolume).toBeLessThanOrEqual(1);
    // fresh instance reads the same normalized state (user-visible seam)
    expect(new SettingsServiceImpl(p).get().density).toBe('spacious');
  });
  it('set(null) and set(array) are no-ops that keep current state', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-setseam2-'));
    const svc = new SettingsServiceImpl(path.join(dir, 'settings.json'));
    svc.set({ density: 'compact' });
    expect(() => svc.set(null as never)).not.toThrow();
    expect(() => svc.set([] as never)).not.toThrow();
    expect(svc.get().density).toBe('compact');
  });
});
