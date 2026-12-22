import { describe, it, expect } from 'vitest';
import { resolveDohUrl, dohProviderId, DOH_PROVIDERS } from '../src/shared/doh';

describe('resolveDohUrl private-prefix neighbors (Rust doh.rs parity)', () => {
  it('172.16/12 boundary: 172.15 and 172.32 public, 172.16 and 172.31 private', () => {
    expect(resolveDohUrl('https://172.15.255.255/')).not.toBeNull();
    expect(resolveDohUrl('https://172.16.0.0/')).toBeNull();
    expect(resolveDohUrl('https://172.31.255.255/')).toBeNull();
    expect(resolveDohUrl('https://172.32.0.0/')).not.toBeNull();
  });

  it('CGNAT 100.64/10 boundary: 100.63 and 100.128 public, 100.64 and 100.127 private', () => {
    expect(resolveDohUrl('https://100.63.255.255/')).not.toBeNull();
    expect(resolveDohUrl('https://100.64.0.0/')).toBeNull();
    expect(resolveDohUrl('https://100.127.255.255/')).toBeNull();
    expect(resolveDohUrl('https://100.128.0.0/')).not.toBeNull();
  });

  it('single-octet neighbors: 127, 10, 192.168, 169.254, 0', () => {
    expect(resolveDohUrl('https://127.0.0.1/')).toBeNull();
    expect(resolveDohUrl('https://128.0.0.1/')).not.toBeNull();
    expect(resolveDohUrl('https://10.0.0.1/')).toBeNull();
    expect(resolveDohUrl('https://11.0.0.1/')).not.toBeNull();
    expect(resolveDohUrl('https://192.168.1.1/')).toBeNull();
    expect(resolveDohUrl('https://192.169.0.1/')).not.toBeNull();
    expect(resolveDohUrl('https://169.254.169.254/')).toBeNull();
    expect(resolveDohUrl('https://169.255.0.1/')).not.toBeNull();
    expect(resolveDohUrl('https://0.0.0.0/')).toBeNull();
    expect(resolveDohUrl('https://1.0.0.1/')).not.toBeNull();
  });

  it('IPv6: every literal blocked; known ids and custom public https allowed', () => {
    expect(resolveDohUrl('https://[::1]/')).toBeNull();
    expect(resolveDohUrl('https://[2606:4700:4700::1111]/')).toBeNull();
    expect(resolveDohUrl('Cloudflare')).toBe(DOH_PROVIDERS[0].url);
    expect(resolveDohUrl(' https://doh.example.org/dns-query ')).toBe('https://doh.example.org/dns-query'); // trimmed
    expect(dohProviderId('cloudflare')).toBe('cloudflare');
    expect(dohProviderId('https://doh.example.org/dns-query')).toBeNull();
  });
});
