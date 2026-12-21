import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SettingsServiceImpl } from '../src/main/settings';

function getWith(raw: Record<string, unknown>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-accent-'));
  const p = path.join(dir, 'settings.json');
  fs.writeFileSync(p, JSON.stringify(raw));
  return new SettingsServiceImpl(p).get();
}

describe('accentColor normalization', () => {
  it.each([
    ['#a1b2c3', '#a1b2c3'],
    ['#A1B2C3', '#A1B2C3'],
    ['#abc', ''],
    ['#aabbccdd', ''],
    ['red', ''],
    ['url(javascript:alert(1))', ''],
    ['#ff5d8f', '#ff5d8f'],
    ['', ''],
  ])('accentColor %j → %j', (input, expected) => {
    expect(getWith({ accentColor: input }).accentColor).toBe(expected);
  });
  it('legacy theme + brand rose clears the accent (mapped theme accent applies)', () => {
    const s = getWith({ themeId: 'paper-light', accentColor: '#ff5d8f' });
    expect(s.accentColor).toBe('');
  });
});
