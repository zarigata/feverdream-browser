import { describe, expect, it } from 'vitest';
import { resolveDohUrl, dohProviderId, DOH_PROVIDERS } from '../src/shared/doh';

describe('DoH equivalence: id and URL forms resolve identically', () => {
  it('every built-in provider: id form and URL form agree', () => {
    for (const p of DOH_PROVIDERS) {
      expect(resolveDohUrl(p.id)).toBe(p.url);
      expect(resolveDohUrl(p.url)).toBe(p.url);
      expect(dohProviderId(p.id)).toBe(p.id);
      expect(dohProviderId(p.url)).toBe(p.id);
    }
  });
  it('case-insensitive ids resolve the same', () => {
    expect(resolveDohUrl('CLOUDFLARE')).toBe(resolveDohUrl('cloudflare'));
    expect(resolveDohUrl(' Quad9 ')).toBe(resolveDohUrl('quad9'));
  });
  it('private/loopback/metadata custom endpoints are rejected in both forms', () => {
    const bad = [
      'https://localhost/dns-query',
      'https://127.0.0.1/dns-query',
      'https://10.0.0.5/dns-query',
      'https://172.16.0.1/dns-query',
      'https://192.168.1.1/dns-query',
      'https://169.254.169.254/latest/meta-data',
      'https://[::1]/dns-query',
      'http://dns.example.com/dns-query', // plain http not allowed
    ];
    for (const u of bad) {
      expect(resolveDohUrl(u), u).toBeNull();
      expect(dohProviderId(u), u).toBeNull();
    }
  });
  it('public custom https endpoint resolves and has no built-in id', () => {
    expect(resolveDohUrl('https://doh.example.com/dns-query')).toBe('https://doh.example.com/dns-query');
    expect(dohProviderId('https://doh.example.com/dns-query')).toBeNull();
  });
  it('two equivalent sequences yield the same final provider', () => {
    const seqA = ['cloudflare', 'CLOUDFLARE', 'https://cloudflare-dns.com/dns-query'];
    const seqB = ['https://cloudflare-dns.com/dns-query', 'cloudflare'];
    expect(seqA.map(resolveDohUrl)).toEqual(seqB.map(resolveDohUrl).concat(seqB.map(resolveDohUrl).slice(0, 1)));
    expect(dohProviderId(seqA.at(-1)!)).toBe('cloudflare');
  });
});
