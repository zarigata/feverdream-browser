import { describe, it, expect } from 'vitest';
import { looksLikeUrl, domainOf, hostnameOf, resolveAddress } from '../src/shared/url';

describe('url.ts port / IPv4 / domain boundaries (independent URL oracle)', () => {
  it('port bounds -1/0/+1: 0 rejected, 1 and 65535 accepted, 65536 rejected', () => {
    for (const [host, ok] of [
      ['example.com:0', false],
      ['example.com:1', true],
      ['example.com:65535', true],
      ['example.com:65536', false],
      ['example.com:99999', false],
      ['localhost:0', false],
      ['localhost:1', true],
      ['localhost:65535', true],
      ['localhost:65536', false],
      ['127.0.0.1:0', false],
      ['127.0.0.1:65535', true],
      ['127.0.0.1:65536', false],
      ['http://example.com:0/', false],
      ['http://example.com:65535/', true],
      ['http://example.com:65536/', false],
    ] as const) {
      expect(looksLikeUrl(host), host).toBe(ok);
    }
  });

  it('hex / non-decimal ports are rejected everywhere (Number smuggling guard)', () => {
    for (const bad of [
      'example.com:0x50',
      'localhost:0x50',
      '127.0.0.1:0x50',
      'http://example.com:0x50/',
      'http://example.com:abc/',
      'example.com:abc',
      'http://example.com:/',
    ]) {
      expect(looksLikeUrl(bad), bad).toBe(false);
    }
  });

  it('IPv4 octet 255 accepted, 256 rejected, oracle agrees on hostname', () => {
    expect(looksLikeUrl('255.255.255.255')).toBe(true);
    expect(looksLikeUrl('256.1.1.1')).toBe(false);
    expect(looksLikeUrl('http://256.1.1.1/')).toBe(false);
    expect(looksLikeUrl('255.255.255.255:8080')).toBe(true);
    expect(looksLikeUrl('255.255.255.256')).toBe(false);
    // Oracle: WHATWG URL rejects out-of-range IPv4 as well.
    expect(() => new URL('http://256.1.1.1/')).toThrow();
    expect(hostnameOf('http://255.255.255.255:8080/')).toBe('255.255.255.255');
  });

  it('domainOf: IPs/localhost/single-label are identity; two-level TLD keeps 3 labels', () => {
    expect(domainOf('https://127.0.0.1:8080/x')).toBe('127.0.0.1');
    expect(domainOf('https://localhost:3000/')).toBe('localhost');
    expect(domainOf('https://intranet/path')).toBe('intranet');
    expect(domainOf('https://a.example.co.uk/')).toBe('example.co.uk');
    expect(domainOf('https://example.co.uk/')).toBe('example.co.uk');
    expect(domainOf('https://deep.sub.example.com.br/')).toBe('example.com.br');
    expect(domainOf('https://sub.example.com/')).toBe('example.com');
    expect(domainOf('https://www.example.com./')).toBe('example.com'); // trailing-dot FQDN
    expect(domainOf('not a url')).toBe('');
  });

  it('resolveAddress never upgrades invalid ports to https:// navigation', () => {
    expect(resolveAddress('example.com:65536').isSearch).toBe(true);
    expect(resolveAddress('example.com:65535').url).toBe('https://example.com:65535');
    expect(resolveAddress('example.com:0x50').isSearch).toBe(true);
    expect(resolveAddress('256.1.1.1').isSearch).toBe(true);
  });
});
