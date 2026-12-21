import { describe, expect, it } from 'vitest';
import { resolveAddress } from '../src/shared/url';
import { SettingsServiceImpl } from '../src/main/settings';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function makeSettings() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-resaddr-'));
  const s = new SettingsServiceImpl(path.join(dir, 'settings.json'));
  return s.get();
}

describe('resolveAddress port/scheme disambiguation (fresh seed)', () => {
  const settings = makeSettings();
  it('host:port with non-numeric port resolves as search, not navigation', () => {
    expect(resolveAddress('example.com:abc', settings).isSearch).toBe(true);
  });
  it('host:port with valid port resolves as navigation', () => {
    const result = resolveAddress('example.com:8080', settings);
    expect(result.isSearch).toBe(false);
    expect(result.url).toBe('https://example.com:8080');
  });
  it('scheme with port resolves as navigation', () => {
    expect(resolveAddress('http://example.com:8080', settings).url).toBe('http://example.com:8080');
  });
  it('feverdream:// internal scheme resolves as navigation', () => {
    expect(resolveAddress('feverdream://settings', settings).isSearch).toBe(false);
  });
});
