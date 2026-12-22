import { describe, it, expect } from 'vitest';
import { looksLikeUrl, resolveAddress, domainOf, formatBytes, formatDuration } from '../src/shared/url';

describe('looksLikeUrl port/IPv4 boundaries', () => {
  it('port: 0 rejected, 1 accepted, 65535 accepted, 65536 rejected, hex/empty rejected', () => {
    expect(looksLikeUrl('example.com:0')).toBe(false);
    expect(looksLikeUrl('example.com:1')).toBe(true);
    expect(looksLikeUrl('example.com:65535')).toBe(true);
    expect(looksLikeUrl('example.com:65536')).toBe(false);
    expect(looksLikeUrl('example.com:0x50')).toBe(false);
    expect(looksLikeUrl('example.com:')).toBe(false);
    expect(looksLikeUrl('localhost:0')).toBe(false);
    expect(looksLikeUrl('localhost:3000')).toBe(true);
    expect(looksLikeUrl('http://example.com:0/')).toBe(false);
    expect(looksLikeUrl('http://example.com:65536/')).toBe(false);
    expect(looksLikeUrl('http://example.com:65535/')).toBe(true);
    expect(looksLikeUrl('http://[::1]:65536/')).toBe(false);
    expect(looksLikeUrl('http://[::1]:8080/')).toBe(true);
  });

  it('IPv4 octets: 255 ok, 256 bad, in bare and scheme forms', () => {
    expect(looksLikeUrl('255.255.255.255')).toBe(true);
    expect(looksLikeUrl('256.0.0.1')).toBe(false);
    expect(looksLikeUrl('http://256.1.1.1/')).toBe(false);
    expect(looksLikeUrl('http://255.255.255.255:99999/')).toBe(false);
    expect(looksLikeUrl('1.2.3.999')).toBe(false);
    expect(looksLikeUrl('1.2.3')).toBe(false);
  });

  it('bare TLDs and host:port typos are search text; dangerous schemes searched', () => {
    expect(looksLikeUrl('co.uk')).toBe(false);
    expect(looksLikeUrl('example.co.uk')).toBe(true);
    expect(looksLikeUrl('localhost:abc')).toBe(false);
    expect(looksLikeUrl('intranet:abc')).toBe(false);
    expect(looksLikeUrl('example.com:abc')).toBe(false);
    expect(resolveAddress('javascript:alert(1)').isSearch).toBe(true);
    expect(resolveAddress('data:text/html,x').isSearch).toBe(true);
    expect(resolveAddress('example.com').url).toBe('https://example.com');
    expect(resolveAddress('localhost:3000').url).toBe('http://localhost:3000');
    expect(resolveAddress('').url).toBe('feverdream://newtab');
    expect(resolveAddress('feverdream://x:99999/').isSearch).toBe(true);
  });

  it('domainOf: eTLD+1, IPs/localhost/single-label keep whole host', () => {
    expect(domainOf('https://www.example.com/path')).toBe('example.com');
    expect(domainOf('https://a.b.example.co.uk/')).toBe('example.co.uk');
    expect(domainOf('https://127.0.0.1:8080/')).toBe('127.0.0.1');
    expect(domainOf('http://localhost/')).toBe('localhost');
    expect(domainOf('https://intranet/')).toBe('intranet');
    expect(domainOf('https://example.com./')).toBe('example.com');
  });

  it('formatBytes/Duration boundaries', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(-1)).toBe('0 B');
    expect(formatBytes(1023)).toBe('1023 B');
    expect(formatBytes(1024)).toBe('1.0 KB');
    expect(formatBytes(1024 ** 5)).toBe('1024.0 TB'); // capped at TB
    expect(formatDuration(-1)).toBe('0:00');
    expect(formatDuration(59)).toBe('0:59');
    expect(formatDuration(60)).toBe('1:00');
    expect(formatDuration(3599)).toBe('59:59');
    expect(formatDuration(3600)).toBe('1:00:00');
    expect(formatDuration(3661.9)).toBe('1:01:01');
  });
});
