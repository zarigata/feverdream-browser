import { describe, it, expect } from 'vitest';
import { SettingsServiceImpl } from '../src/main/settings';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dirs: string[] = [];
function fresh() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-css-'));
  dirs.push(dir);
  return new SettingsServiceImpl(path.join(dir, 'settings.json'));
}

describe('customCss 100k UTF-16 unit bound (Rust settings.rs parity)', () => {
  it('plain ASCII truncates to exactly 100,000 units', () => {
    const next = fresh().set({ customCss: 'x'.repeat(150_000) } as never);
    expect(next.customCss.length).toBe(100_000);
  });

  it('99,999 ASCII + emoji (2 units) = 100,001 units: emoji dropped entirely', () => {
    const next = fresh().set({ customCss: `${'x'.repeat(99_999)}\u{1F600}` } as never);
    expect(next.customCss.length).toBe(99_999);
    expect(next.customCss.endsWith('\u{1F600}')).toBe(false);
  });

  it('99,998 ASCII + emoji = exactly 100,000 units: emoji kept', () => {
    const next = fresh().set({ customCss: `${'x'.repeat(99_998)}\u{1F600}` } as never);
    expect(next.customCss.length).toBe(100_000);
    expect(next.customCss.endsWith('\u{1F600}')).toBe(true);
  });

  it('100,000-unit cap measured in UTF-16 units, not code points', () => {
    const next = fresh().set({ customCss: '\u{1F600}'.repeat(60_000) } as never);
    expect(next.customCss.length).toBe(100_000);
    expect([...next.customCss].length).toBe(50_000);
  });
});
