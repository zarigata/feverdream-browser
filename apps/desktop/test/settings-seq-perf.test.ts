import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SettingsServiceImpl } from '../src/main/settings';

describe('SettingsService set() perf baseline', () => {
  it('1000 sets stay under 2s and final state is the last write', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-setperf-'));
    const s = new SettingsServiceImpl(path.join(dir, 'settings.json'));
    const t0 = performance.now();
    for (let i = 0; i < 1000; i++) s.set({ soundVolume: i / 1000 });
    const ms = performance.now() - t0;
    expect(ms).toBeLessThan(2000);
    expect(s.get().soundVolume).toBe(0.999);
  });
});
