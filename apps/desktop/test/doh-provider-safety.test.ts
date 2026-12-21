import { describe, expect, it } from 'vitest';
import { resolveDohUrl } from '../src/shared/doh';

describe('resolveDohUrl poisoned values', () => {
  it.each([
    ['cloudflare', 'https://cloudflare-dns.com/dns-query'],
    ['Cloudflare', 'https://cloudflare-dns.com/dns-query'],
    ['http://dns.example/dns-query', null],
    ['https://localhost/dns-query', null],
    ['https://169.254.169.254/latest/meta-data', null],
    ['https://100.64.1.1/dns-query', null],
    ['https://100.128.1.1/dns-query', 'https://100.128.1.1/dns-query'],
    ['https://[::1]/dns-query', null],
    ['https://dns.example/dns-query', 'https://dns.example/dns-query'],
    ['', null],
    [123, null],
    [null, null],
  ])('resolveDohUrl(%j) → %j', (input, expected) => {
    expect(resolveDohUrl(input)).toBe(expected);
  });
});
