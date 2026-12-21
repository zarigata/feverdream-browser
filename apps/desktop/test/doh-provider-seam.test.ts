import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveDohUrl, dohProviderId } from '../src/shared/doh';
import { SettingsServiceImpl } from '../src/main/settings';

describe('DoH provider seam', () => {
  it('custom public https URL with query string passes through', () => {
    expect(resolveDohUrl('https://doh.example/dns-query?dns={dns}')).toBe('https://doh.example/dns-query?dns={dns}');
  });
  it('http: and private hosts rejected', () => {
    expect(resolveDohUrl('http://doh.example/dns-query')).toBeNull();
    expect(resolveDohUrl('https://127.0.0.1/dns-query')).toBeNull();
    expect(resolveDohUrl('https://169.254.169.254/latest')).toBeNull();
    expect(resolveDohUrl('https://100.64.0.1/dns-query')).toBeNull();
    expect(resolveDohUrl('https://[::1]/dns-query')).toBeNull();
  });
  it('poisoned settings file falls back to default provider via SettingsService', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dohseam-'));
    const file = path.join(dir, 'settings.json');
    fs.writeFileSync(file, JSON.stringify({ dohProvider: 'https://127.0.0.1/dns-query' }));
    const svc = new SettingsServiceImpl(file);
    expect(svc.get().dohProvider).toBe('https://cloudflare-dns.com/dns-query');
    expect(dohProviderId(svc.get().dohProvider)).toBe('cloudflare');
  });
  it('known provider id maps to canonical URL case-insensitively', () => {
    expect(resolveDohUrl('GOOGLE')).toBe('https://dns.google/dns-query');
    expect(dohProviderId('Quad9')).toBe('quad9');
  });
});
