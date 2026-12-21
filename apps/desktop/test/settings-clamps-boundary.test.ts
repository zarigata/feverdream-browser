import { describe, expect, it } from 'vitest';
import { SettingsServiceImpl } from '../src/main/settings';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function setAndGet(patch: Record<string, unknown>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-clamp-'));
  const s = new SettingsServiceImpl(path.join(dir, 'settings.json'));
  s.set(patch as never);
  return s.get();
}

describe('Settings clamp boundaries', () => {
  it('soundVolume: -1→0, 0→0, 0.5→0.5, 1→1, 1.5→1', () => {
    expect(setAndGet({ soundVolume: -1 }).soundVolume).toBe(0);
    expect(setAndGet({ soundVolume: 0 }).soundVolume).toBe(0);
    expect(setAndGet({ soundVolume: 0.5 }).soundVolume).toBe(0.5);
    expect(setAndGet({ soundVolume: 1 }).soundVolume).toBe(1);
    expect(setAndGet({ soundVolume: 1.5 }).soundVolume).toBe(1);
  });
  it('sidebarWidth: 43→44, 44→44, 45→45, 80→80, 81→80', () => {
    expect(setAndGet({ sidebarWidth: 43 }).sidebarWidth).toBe(44);
    expect(setAndGet({ sidebarWidth: 44 }).sidebarWidth).toBe(44);
    expect(setAndGet({ sidebarWidth: 45 }).sidebarWidth).toBe(45);
    expect(setAndGet({ sidebarWidth: 80 }).sidebarWidth).toBe(80);
    expect(setAndGet({ sidebarWidth: 81 }).sidebarWidth).toBe(80);
  });
  it('autoSleepMinutes integer: 0.9→0, 1.9→1, 1440→1440, 1441→1440', () => {
    expect(setAndGet({ autoSleepMinutes: 0.9 }).autoSleepMinutes).toBe(0);
    expect(setAndGet({ autoSleepMinutes: 1.9 }).autoSleepMinutes).toBe(1);
    expect(setAndGet({ autoSleepMinutes: 1440 }).autoSleepMinutes).toBe(1440);
    expect(setAndGet({ autoSleepMinutes: 1441 }).autoSleepMinutes).toBe(1440);
  });
  it('NaN / Infinity / string fallback', () => {
    expect(setAndGet({ soundVolume: NaN }).soundVolume).toBe(0.5);
    expect(setAndGet({ soundVolume: Infinity }).soundVolume).toBe(0.5);
    expect(setAndGet({ soundVolume: 'loud' }).soundVolume).toBe(0.5);
  });
});
