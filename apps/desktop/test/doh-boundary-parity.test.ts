import { describe, it, expect } from 'vitest';
import { resolveDohUrl, dohProviderId } from '../src/shared/doh';

const rust = require('../../../native/core/index.cjs') as {
  resolveDohUrl: (p: string) => string | null;
  dohProviderId: (p: string) => string | null;
};

const resolveRust = (p: string) => rust.resolveDohUrl(p) as string | null;
const idRust = (p: string) => rust.dohProviderId(p) as string | null;

describe('DoH private-host boundary parity (TS vs Rust)', () => {
  it('172.16.0.0/12 edges: 15 blocked? no — 15 public, 16..31 private, 32 public', () => {
    for (const host of ['172.15.0.1', '172.16.0.1', '172.31.255.254', '172.32.0.1']) {
      const ts = resolveDohUrl(`https://${host}/dns-query`);
      const rs = resolveRust(`https://${host}/dns-query`);
      expect(rs).toBe(ts);
      const expectedPublic = host.startsWith('172.15.') || host.startsWith('172.32.');
      expect(ts).toBe(expectedPublic ? `https://${host}/dns-query` : null);
    }
  });

  it('100.64.0.0/10 edges: 63 public, 64..127 private, 128 public', () => {
    for (const host of ['100.63.0.1', '100.64.0.1', '100.127.255.254', '100.128.0.1']) {
      const ts = resolveDohUrl(`https://${host}/dns-query`);
      const rs = resolveRust(`https://${host}/dns-query`);
      expect(rs).toBe(ts);
      const expectedPublic = host.startsWith('100.63.') || host.startsWith('100.128.');
      expect(ts).toBe(expectedPublic ? `https://${host}/dns-query` : null);
    }
  });

  it('other private ranges and IPv6 prefixes agree', () => {
    const privateHosts = [
      '127.0.0.1', '127.255.255.255', '10.0.0.1', '192.168.1.1', '169.254.1.1', '0.0.0.0',
      'localhost', 'foo.localhost', 'foo.local', '::1', '[::1]', '[fe80::1]', '[fc00::1]',
      '[fd12::1]', '[ff02::1]', '::ffff:1.2.3.4',
    ];
    for (const host of privateHosts) {
      const url = host.startsWith('[') ? `https://${host}/dns-query` : `https://${host}/dns-query`;
      expect(resolveDohUrl(url), host).toBeNull();
      expect(resolveRust(url), host).toBeNull();
    }
  });

  it('public hosts and provider ids agree', () => {
    for (const host of ['1.1.1.1', '8.8.8.8', '93.184.216.34', 'dns.example.com', 'FE80.example.com', 'fc00.example.com']) {
      // FE80.example.com / fc00.example.com are hostnames, not IP literals:
      // both implementations prefix-match on the raw string, so parity is
      // the assertion, not publicity.
      const url = `https://${host}/dns-query`;
      expect(resolveRust(url), host).toBe(resolveDohUrl(url));
    }
    for (const id of ['cloudflare', 'CLOUDFLARE', ' quad9 ', 'google', 'unknown', '', '  ']) {
      expect(resolveRust(id)).toBe(resolveDohUrl(id));
      expect(idRust(id)).toBe(dohProviderId(id));
    }
    expect(resolveDohUrl('http://dns.example.com/dns-query')).toBeNull();
    expect(resolveRust('http://dns.example.com/dns-query')).toBeNull();
  });

  it('scheme-relative / malformed input rejected by both', () => {
    for (const bad of ['https://', '://x', 'https://[::1', 'ftp://dns.example.com', 'https://[::1']) {
      expect(resolveDohUrl(bad), bad).toBeNull();
      expect(resolveRust(bad), bad).toBeNull();
    }
  });

  it('triple-slash collapses to a domain host in both parsers (parity, not rejection)', () => {
    // Both `url` crate and WHATWG URL parse `https:///path` as host `path`.
    expect(resolveDohUrl('https:///path')).toBe(resolveRust('https:///path'));
    expect(resolveRust('https:///path')).toBe('https:///path');
  });
});
