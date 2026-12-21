import { describe, expect, it, vi } from 'vitest';
import { SettingsServiceImpl } from '../src/main/settings';
import { DEFAULT_SETTINGS } from '../src/shared/defaults';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function make() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-reset-'));
  return new SettingsServiceImpl(path.join(dir, 'settings.json'));
}

describe('SettingsService reset/set sequences', () => {
  it('throwing listener does not abort reset; other listeners still fire', () => {
    const s = make();
    const spy = vi.fn();
    s.subscribe(() => { throw new Error('boom'); });
    s.subscribe(spy);
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    s.reset();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(s.get().soundVolume).toBe(DEFAULT_SETTINGS.soundVolume);
    errSpy.mockRestore();
  });
  it('double reset is idempotent', () => {
    const s = make();
    s.set({ soundVolume: 0.1 });
    const first = s.reset();
    const second = s.reset();
    expect(second.soundVolume).toBe(first.soundVolume);
    expect(second).toEqual(first);
  });
  it('set → reset → set round-trip reaches user state', () => {
    const s = make();
    s.set({ soundVolume: 0.9, sidebarWidth: 70 });
    expect(s.get().sidebarWidth).toBe(70);
    s.reset();
    expect(s.get().sidebarWidth).toBe(DEFAULT_SETTINGS.sidebarWidth);
    s.set({ soundVolume: 0.25 });
    expect(s.get().soundVolume).toBe(0.25);
    expect(s.get().sidebarWidth).toBe(DEFAULT_SETTINGS.sidebarWidth);
  });
  it('unsubscribe stops notifications', () => {
    const s = make();
    const spy = vi.fn();
    const off = s.subscribe(spy);
    s.set({ soundVolume: 0.3 });
    off();
    s.set({ soundVolume: 0.4 });
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
