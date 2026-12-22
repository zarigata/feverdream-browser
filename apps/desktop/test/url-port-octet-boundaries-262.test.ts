import { describe, it, expect } from 'vitest';
import { looksLikeUrl, normalizeNavUrl } from '../src/shared/url';

describe('omnibox port/octet boundaries 262', () => {
  it('bare host ports: 0 rejected, 1 accepted, 65535 accepted, 65536 rejected', () => {
    expect(looksLikeUrl('example.com:0')).toBe(false);
    expect(looksLikeUrl('example.com:1')).toBe(true);
    expect(looksLikeUrl('example.com:65535')).toBe(true);
    expect(looksLikeUrl('example.com:65536')).toBe(false);
    expect(looksLikeUrl('localhost:0')).toBe(false);
    expect(looksLikeUrl('localhost:65535')).toBe(true);
    expect(looksLikeUrl('localhost:65536')).toBe(false);
  });

  it('IPv4 octets: 255 ok, 256 rejected; ports still checked', () => {
    expect(looksLikeUrl('255.255.255.255')).toBe(true);
    expect(looksLikeUrl('256.1.1.1')).toBe(false);
    expect(looksLikeUrl('1.2.3.256')).toBe(false);
    expect(looksLikeUrl('255.255.255.255:65535')).toBe(true);
    expect(looksLikeUrl('255.255.255.255:65536')).toBe(false);
    expect(looksLikeUrl('255.255.255.255:0')).toBe(false);
  });

  it('scheme URLs: http://256.1.1.1 and http://host:65536 rejected', () => {
    expect(looksLikeUrl('http://256.1.1.1/')).toBe(false);
    expect(looksLikeUrl('http://255.255.255.255/')).toBe(true);
    expect(looksLikeUrl('http://example.com:65535/')).toBe(true);
    expect(looksLikeUrl('http://example.com:65536/')).toBe(false);
    expect(looksLikeUrl('http://example.com:0/')).toBe(false);
    expect(looksLikeUrl('http://example.com:abc/')).toBe(false);
  });

  it('hex port smuggling rejected (Number 0x50 === 80)', () => {
    expect(looksLikeUrl('example.com:0x50')).toBe(false);
    expect(looksLikeUrl('http://example.com:0x50/')).toBe(false);
  });

  it('normalizeNavUrl routes invalid ports to search', () => {
    expect(normalizeNavUrl('example.com:65536')).toMatch(/search|q=/i);
    expect(normalizeNavUrl('example.com:65535')).toBe('https://example.com:65535');
  });
});
