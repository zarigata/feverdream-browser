import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SettingsServiceImpl } from '../src/main/settings';

const makeSvc = () => new SettingsServiceImpl(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-set-clamp-')), 's.json'));

describe('normalizeSettings clamp/floor -1/0/+1 vs Rust settings.rs', () => {
  it('integer fields floor after bounding: 1440.9 -> 1440, 0.9 -> 0, -0.5 -> 0', () => {
    const svc = makeSvc();
    expect(svc.set({ autoSleepMinutes: 1440.9 }).autoSleepMinutes).toBe(1440);
    expect(svc.set({ autoSleepMinutes: 0.9 }).autoSleepMinutes).toBe(0);
    expect(svc.set({ autoSleepMinutes: -0.5 }).autoSleepMinutes).toBe(0);
    expect(svc.set({ autoSleepMinutes: 1441 }).autoSleepMinutes).toBe(1440);
  });

  it('non-integer clamps keep fractions: soundVolume 0.5 -> 0.5, 1.9 -> 1, -1 -> 0', () => {
    const svc = makeSvc();
    expect(svc.set({ soundVolume: 0.5 }).soundVolume).toBe(0.5);
    expect(svc.set({ soundVolume: 1.9 }).soundVolume).toBe(1);
    expect(svc.set({ soundVolume: -1 }).soundVolume).toBe(0);
  });

  it('sidebarWidth boundaries: 43 -> 44, 44 -> 44, 80 -> 80, 81 -> 80', () => {
    const svc = makeSvc();
    expect(svc.set({ sidebarWidth: 43 }).sidebarWidth).toBe(44);
    expect(svc.set({ sidebarWidth: 44 }).sidebarWidth).toBe(44);
    expect(svc.set({ sidebarWidth: 80 }).sidebarWidth).toBe(80);
    expect(svc.set({ sidebarWidth: 81 }).sidebarWidth).toBe(80);
  });

  it('non-finite and non-number fall back to defaults (JSON can carry Infinity via set)', () => {
    const svc = makeSvc();
    expect(svc.set({ soundVolume: Number.NaN }).soundVolume).toBe(0.5);
    expect(svc.set({ soundVolume: Number.POSITIVE_INFINITY }).soundVolume).toBe(0.5);
    expect(svc.set({ soundVolume: '0.2' as never }).soundVolume).toBe(0.5);
  });
});
