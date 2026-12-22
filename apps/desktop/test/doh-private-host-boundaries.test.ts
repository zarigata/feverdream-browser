import { describe, it, expect } from 'vitest';
import { resolveDohUrl, dohProviderId } from '../src/shared/doh';

describe('resolveDohUrl: private-host boundary parity with Rust doh.rs', () => {
  it('172.16/12 edges: 15 and 32 public, 16 and 31 private', () => {
    expect(resolveDohUrl('https://172.15.0.1/')).toBe('https://172.15.0.1/');
    expect(resolveDohUrl('https://172.32.0.1/')).toBe('https://172.32.0.1/');
    expect(resolveDohUrl('https://172.16.0.1/')).toBeNull();
    expect(resolveDohUrl('https://172.31.255.255/')).toBeNull();
  });

  it('CGNAT 100.64/10 edges: 63 and 128 public, 64 and 127 private', () => {
    expect(resolveDohUrl('https://100.63.255.255/')).toBe('https://100.63.255.255/');
    expect(resolveDohUrl('https://100.128.0.0/')).toBe('https://100.128.0.0/');
    expect(resolveDohUrl('https://100.64.0.0/')).toBeNull();
    expect(resolveDohUrl('https://100.127.0.1/')).toBeNull();
  });

  it('loopback / link-local / metadata neighbors', () => {
    expect(resolveDohUrl('https://127.0.0.1/')).toBeNull();
    expect(resolveDohUrl('https://128.0.0.1/')).toBe('https://128.0.0.1/');
    expect(resolveDohUrl('https://169.254.169.254/')).toBeNull();
    expect(resolveDohUrl('https://169.253.0.1/')).toBe('https://169.253.0.1/');
    expect(resolveDohUrl('https://169.255.0.1/')).toBe('https://169.255.0.1/');
    expect(resolveDohUrl('https://192.168.1.1/')).toBeNull();
    expect(resolveDohUrl('https://192.169.0.1/')).toBe('https://192.169.0.1/');
  });

  it('hostnames are case-insensitive; localhost look-alikes behave by suffix', () => {
    expect(resolveDohUrl('https://LOCALHOST/')).toBeNull();
    expect(resolveDohUrl('https://LOCALHOST.evil.com/')).toBe('https://LOCALHOST.evil.com/');
    expect(resolveDohUrl('https://foo.localhost/')).toBeNull();
    expect(resolveDohUrl('https://printer.local/')).toBeNull();
    expect(resolveDohUrl('https://notlocal.example/')).toBe('https://notlocal.example/');
  });

  it('any IPv6 literal is blocked; non-strings and blanks rejected', () => {
    expect(resolveDohUrl('https://[2606:4700:4700::1111]/')).toBeNull();
    expect(resolveDohUrl('https://[::ffff:8.8.8.8]/')).toBeNull();
    expect(resolveDohUrl(42 as never)).toBeNull();
    expect(resolveDohUrl('')).toBeNull();
    expect(resolveDohUrl('   ')).toBeNull();
  });

  it('dohProviderId round-trips known ids/URLs only', () => {
    expect(dohProviderId('Cloudflare')).toBe('cloudflare');
    expect(dohProviderId('https://dns.google/dns-query')).toBe('google');
    expect(dohProviderId('https://doh.example.org/dns-query')).toBeNull();
    expect(dohProviderId('https://localhost/')).toBeNull();
  });
});
