import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SettingsServiceImpl } from '../src/main/settings';

function getWith(raw: Record<string, unknown>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-pageurl-'));
  const p = path.join(dir, 'settings.json');
  fs.writeFileSync(p, JSON.stringify(raw));
  return new SettingsServiceImpl(p).get();
}

describe('safePageUrl via get() on poisoned disk state', () => {
  it.each([
    ['javascript:alert(1)', 'feverdream://newtab'],
    ['file:///etc/passwd', 'feverdream://newtab'],
    ['data:text/html,<script>', 'feverdream://newtab'],
    ['  https://example.com/  ', 'https://example.com/'],
    ['feverdream://history', 'feverdream://history'],
    ['about:blank', 'about:blank'],
    ['', 'feverdream://newtab'],
    ['ftp://example.com/', 'feverdream://newtab'],
  ])('homepage %j → %j', (input, expected) => {
    expect(getWith({ homepage: input }).homepage).toBe(expected);
  });
  it('case and control-char bypasses fall back to newtab', () => {
    expect(getWith({ homepage: 'JAVASCRIPT:alert(1)' }).homepage).toBe('feverdream://newtab');
    expect(getWith({ homepage: '\x01javascript:alert(1)' }).homepage).toBe('feverdream://newtab');
    expect(getWith({ homepage: 'JaVaScRiPt:alert(1)' }).homepage).toBe('feverdream://newtab');
  });
  it('newTabUrl uses the same guard', () => {
    expect(getWith({ newTabUrl: 'javascript:alert(1)' }).newTabUrl).toBe('feverdream://newtab');
  });
});
