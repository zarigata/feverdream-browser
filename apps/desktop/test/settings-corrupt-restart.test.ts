import { describe, it, expect, afterEach, vi } from 'vitest';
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

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-settings-'));
  dirs.push(dir);
  return path.join(dir, 'settings.json');
}

describe('SettingsServiceImpl restart / corrupt-save resilience', () => {
  it('custom values persist across a restart (new instance)', () => {
    const p = fixture();
    const first = new SettingsServiceImpl(p);
    first.set({ sidebarWidth: 72, soundVolume: 0.25, themeId: 'nord-frost', autoSleepMinutes: 30 });
    const second = new SettingsServiceImpl(p);
    expect(second.get().sidebarWidth).toBe(72);
    expect(second.get().soundVolume).toBe(0.25);
    expect(second.get().themeId).toBe('nord-frost');
    expect(second.get().autoSleepMinutes).toBe(30);
  });

  it('missing file falls back to defaults', () => {
    const p = fixture();
    expect(new SettingsServiceImpl(p).get()).toEqual(DEFAULT_SETTINGS);
  });

  it('corrupt JSON / non-object payloads fall back to defaults, not throw', () => {
    for (const payload of ['{not json', '[1,2,3]', '"hello"', '42', 'null', '']) {
      const p = fixture();
      fs.writeFileSync(p, payload);
      const svc = new SettingsServiceImpl(p);
      expect(() => svc.get()).not.toThrow();
      expect(svc.get()).toEqual(DEFAULT_SETTINGS);
    }
  });

  it('partially corrupt file: valid fields kept, hostile fields normalized', () => {
    const p = fixture();
    fs.writeFileSync(p, JSON.stringify({
      sidebarWidth: 9999,               // clamp -> 80
      soundVolume: -5,                  // clamp -> 0
      autoSleepMinutes: 2000.7,         // clamp + floor -> 1440
      themeId: 'midnight',               // legacy -> midnight-studio
      accentColor: '#ff5d8f',           // legacy accent cleared
      homepage: 'javascript:alert(1)',  // rejected -> default
      density: 'banana',                 // enum fallback
      dohProvider: 'https://169.254.169.254/dns-query', // private -> default
      injected: 'x',                     // unknown key dropped
    }));
    const got = new SettingsServiceImpl(p).get();
    expect(got.sidebarWidth).toBe(80);
    expect(got.soundVolume).toBe(0);
    expect(got.autoSleepMinutes).toBe(1440);
    expect(got.themeId).toBe('midnight-studio');
    expect(got.accentColor).toBe('');
    expect(got.homepage).toBe(DEFAULT_SETTINGS.homepage);
    expect(got.density).toBe(DEFAULT_SETTINGS.density);
    expect(got.dohProvider).toBe(DEFAULT_SETTINGS.dohProvider);
    expect('injected' in got).toBe(false);
  });

  it('set() with non-object patch is a no-op; reset() restores defaults', () => {
    const p = fixture();
    const svc = new SettingsServiceImpl(p);
    svc.set({ sidebarWidth: 60 });
    expect((svc as any).set(null)).toEqual(svc.get());
    expect(svc.get().sidebarWidth).toBe(60);
    expect(svc.reset()).toEqual(DEFAULT_SETTINGS);
    expect(new SettingsServiceImpl(p).get()).toEqual(DEFAULT_SETTINGS);
  });

  it('listener receives (next, previous) and unsubscribe stops delivery', () => {
    const p = fixture();
    const svc = new SettingsServiceImpl(p);
    const seen: [number, number][] = [];
    const unsub = svc.subscribe((next, prev) => seen.push([next.sidebarWidth, prev.sidebarWidth]));
    svc.set({ sidebarWidth: 55 });
    unsub();
    svc.set({ sidebarWidth: 56 });
    expect(seen).toEqual([[55, DEFAULT_SETTINGS.sidebarWidth]]);
  });

  it('orphan tmp file from a crashed write is reaped on load', () => {
    const p = fixture();
    fs.writeFileSync(`${p}.tmp-999-123-abc`, '{partial');
    expect(new SettingsServiceImpl(p).get()).toEqual(DEFAULT_SETTINGS);
    expect(fs.readdirSync(path.dirname(p)).some((f) => f.includes('.tmp-'))).toBe(false);
  });

  it('listener exceptions are swallowed and set() still persists', () => {
    const p = fixture();
    const svc = new SettingsServiceImpl(p);
    svc.subscribe(() => { throw new Error('boom'); });
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => svc.set({ sidebarWidth: 48 })).not.toThrow();
    spy.mockRestore();
    expect(new SettingsServiceImpl(p).get().sidebarWidth).toBe(48);
  });
});
