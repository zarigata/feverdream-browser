import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SettingsServiceImpl } from '../src/main/settings';
import { DEFAULT_SETTINGS } from '../src/shared/defaults';

let dir: string; let file: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-set242-')); file = path.join(dir, 'settings.json'); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
const mk = () => new SettingsServiceImpl(file);

describe('SettingsService state sequence 242', () => {
  it('valid set persists across restart; next hostile patch keeps valid fields, clamps hostile ones', () => {
    mk().set({ themeId: 'nord-frost', sidebarWidth: 64, soundVolume: 0.5 });
    const svc = mk(); // restart
    expect(svc.get().themeId).toBe('nord-frost');
    expect(svc.get().sidebarWidth).toBe(64);
    const next = svc.set({ sidebarWidth: -10, soundVolume: 2, homepage: 'file:///etc/passwd', themeId: 'bogus' });
    expect(next.sidebarWidth).toBe(44); // clamp low
    expect(next.soundVolume).toBe(1); // clamp high
    expect(next.homepage).toBe(DEFAULT_SETTINGS.homepage);
    expect(next.themeId).toBe(DEFAULT_SETTINGS.themeId);
    // restart: normalized values persisted, not raw hostile ones
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(raw.sidebarWidth).toBe(44);
    expect(raw.soundVolume).toBe(1);
    expect(mk().get().themeId).toBe(DEFAULT_SETTINGS.themeId);
  });

  it('orphan tmp + valid main: restart keeps main and reaps tmp', () => {
    mk().set({ themeId: 'nord-frost' });
    fs.writeFileSync(`${file}.tmp-999-1-abc`, '{"themeId":"bogus"}');
    expect(mk().get().themeId).toBe('nord-frost');
    expect(fs.readdirSync(dir).filter((e) => e.includes('.tmp-'))).toHaveLength(0);
  });

  it('torn write (truncated valid JSON) falls back to defaults, then set recovers cleanly', () => {
    mk().set({ themeId: 'nord-frost' });
    const raw = fs.readFileSync(file, 'utf8');
    fs.writeFileSync(file, raw.slice(0, Math.floor(raw.length / 2)));
    expect(mk().get()).toEqual(DEFAULT_SETTINGS);
    const svc = mk();
    expect(svc.get()).toEqual(DEFAULT_SETTINGS); // defaults, not stale nord-frost
    svc.set({ themeId: 'nord-frost' });
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).themeId).toBe('nord-frost');
    expect(mk().get().themeId).toBe('nord-frost');
  });

  it('null / empty file falls back to defaults; reset persists defaults across restart', () => {
    fs.writeFileSync(file, 'null');
    expect(mk().get()).toEqual(DEFAULT_SETTINGS);
    fs.writeFileSync(file, '');
    expect(mk().get()).toEqual(DEFAULT_SETTINGS);
    const svc = mk();
    svc.set({ themeId: 'nord-frost', sidebarWidth: 80 });
    expect(svc.reset().themeId).toBe(DEFAULT_SETTINGS.themeId);
    expect(mk().get()).toEqual(DEFAULT_SETTINGS);
  });

  it('non-object patch is ignored, leaving current state untouched', () => {
    const svc = mk();
    svc.set({ themeId: 'nord-frost' });
    const before = svc.get();
    expect(svc.set(null as any)).toEqual(before);
    expect(svc.set(['themeId'] as any)).toEqual(before);
    expect(mk().get().themeId).toBe('nord-frost');
  });
});
