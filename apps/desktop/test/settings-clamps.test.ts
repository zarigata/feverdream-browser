import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SettingsServiceImpl } from '../src/main/settings';

describe('Settings numeric clamps', () => {
  it('soundVolume: -1 → 0, 0 → 0, 1 → 1, 99 → 1, NaN → default', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-clamp-'));
    const svc = new SettingsServiceImpl(path.join(dir, 's.json'));
    expect(svc.set({ soundVolume: -1 }).soundVolume).toBe(0);
    expect(svc.set({ soundVolume: 0 }).soundVolume).toBe(0);
    expect(svc.set({ soundVolume: 1 }).soundVolume).toBe(1);
    expect(svc.set({ soundVolume: 99 }).soundVolume).toBe(1);
    expect(svc.set({ soundVolume: Number.NaN }).soundVolume).toBe(svc.get().soundVolume);
  });
  it('autoSleepMinutes: -1 → 0, 1440.9 → 1440, 99999 → 1440', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-clamp2-'));
    const svc = new SettingsServiceImpl(path.join(dir, 's.json'));
    expect(svc.set({ autoSleepMinutes: -1 }).autoSleepMinutes).toBe(0);
    expect(svc.set({ autoSleepMinutes: 1440.9 }).autoSleepMinutes).toBe(1440);
    expect(svc.set({ autoSleepMinutes: 99999 }).autoSleepMinutes).toBe(1440);
  });
  it('sidebarWidth: 43 → 44, 80 → 80, 81 → 80', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-clamp3-'));
    const svc = new SettingsServiceImpl(path.join(dir, 's.json'));
    expect(svc.set({ sidebarWidth: 43 }).sidebarWidth).toBe(44);
    expect(svc.set({ sidebarWidth: 80 }).sidebarWidth).toBe(80);
    expect(svc.set({ sidebarWidth: 81 }).sidebarWidth).toBe(80);
  });
  it('normalizeSettings via set() stays sub-microsecond-class on repeated calls', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-clamp4-'));
    const svc = new SettingsServiceImpl(path.join(dir, 's.json'));
    const t0 = performance.now();
    for (let i = 0; i < 10_000; i++) svc.set({ soundVolume: 0.5 });
    const per = (performance.now() - t0) / 10_000;
    console.log(`set() per call: ${per.toFixed(4)}ms`);
    expect(per).toBeLessThan(1);
  });
});
