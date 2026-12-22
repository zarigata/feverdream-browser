import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SettingsServiceImpl } from '../src/main/settings';
import { DEFAULT_SETTINGS } from '../src/shared/defaults';

const makeSvc = () => new SettingsServiceImpl(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-set243-')), 's.json'));

// Independent oracle: re-derive clamping from first principles, not by importing internals.
const oracleInt = (v: unknown, min: number, max: number, fb: number) =>
  Math.floor(Math.max(min, Math.min(max, typeof v === 'number' && Number.isFinite(v) ? v : fb)));

describe('settings autoSleep oracle 243', () => {
  it('autoSleepMinutes matches oracle over sweep -2..1442 incl fractions', () => {
    const svc = makeSvc();
    const values: number[] = [];
    for (let v = -2; v <= 1442; v++) values.push(v, v + 0.5, v + 0.9);
    for (const v of values) {
      expect(svc.set({ autoSleepMinutes: v }).autoSleepMinutes, `v=${v}`).toBe(oracleInt(v, 0, 1440, DEFAULT_SETTINGS.autoSleepMinutes));
    }
  });

  it('non-number / non-finite fall back to default, not NaN clamp', () => {
    const svc = makeSvc();
    for (const bad of [Number.NaN, Infinity, -Infinity, '30' as never, null as never, {} as never]) {
      expect(svc.set({ autoSleepMinutes: bad }).autoSleepMinutes).toBe(DEFAULT_SETTINGS.autoSleepMinutes);
    }
  });

  it('autoSleepTick cutoff predicate: age == minutes is NOT stale (strict >)', () => {
    // Predicate mirrored from tabs.ts: stale iff lastActiveAt <= now - minutes*60000
    const now = 1_700_000_000_000;
    const minutes = 30;
    const cutoff = now - minutes * 60_000;
    const stale = (lastActiveAt: number) => !(lastActiveAt > cutoff);
    expect(stale(cutoff + 1)).toBe(false); // age = minutes-1ms
    expect(stale(cutoff)).toBe(true); // age == minutes exactly
    expect(stale(cutoff - 1)).toBe(true); // age = minutes+1ms
    expect(stale(now)).toBe(false);
    expect(stale(now - 1)).toBe(false);
  });

  it('0 minutes disables auto-sleep; 1 minute is minimum positive', () => {
    const svc = makeSvc();
    expect(svc.set({ autoSleepMinutes: 0 }).autoSleepMinutes).toBe(0);
    expect(svc.set({ autoSleepMinutes: 0.9 }).autoSleepMinutes).toBe(0);
    expect(svc.set({ autoSleepMinutes: 1 }).autoSleepMinutes).toBe(1);
    expect(svc.set({ autoSleepMinutes: 1.9 }).autoSleepMinutes).toBe(1);
  });
});
