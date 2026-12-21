import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SettingsServiceImpl } from '../src/main/settings';

function fixture(): string {
  return path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-setseq-')), 'settings.json');
}

describe('settings set/reset sequence', () => {
  it('repeated patches merge and persist across restart', () => {
    const f = fixture();
    const s = new SettingsServiceImpl(f);
    s.set({ themeId: 'paper-editorial' });
    s.set({ density: 'compact' });
    s.set({ soundVolume: 0.3 });
    const again = new SettingsServiceImpl(f);
    expect(again.get().themeId).toBe('paper-editorial');
    expect(again.get().density).toBe('compact');
    expect(again.get().soundVolume).toBe(0.3);
  });

  it('a throwing listener does not break set or reset', () => {
    const s = new SettingsServiceImpl(fixture());
    s.subscribe(() => { throw new Error('boom'); });
    const seen: string[] = [];
    s.subscribe((_next, previous) => seen.push(previous.themeId));
    expect(s.set({ density: 'spacious' }).density).toBe('spacious');
    expect(s.reset().density).toBe('comfortable');
    expect(seen).toHaveLength(2);
  });

  it('non-object patch is a no-op, not a crash', () => {
    const s = new SettingsServiceImpl(fixture());
    expect(s.set(null as unknown as Partial<import('../src/shared/types').Settings>).themeId).toBe('midnight-studio');
    expect(s.set([] as unknown as Partial<import('../src/shared/types').Settings>).themeId).toBe('midnight-studio');
  });
});
