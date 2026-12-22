import { describe, it, expect } from 'vitest';

const rust = require('../../../native/core/index.cjs') as {
  looksLikeUrl: (value: string) => boolean;
  domainOf: (url: string) => string;
};

describe('Rust address boundaries: ports and IPv4 octets', () => {
  it('port bounds 0, 1, 65535, 65536 on a valid domain', () => {
    expect(rust.looksLikeUrl('example.com:0')).toBe(false); // valid_port is 1..=65535
    expect(rust.looksLikeUrl('example.com:1')).toBe(true);
    expect(rust.looksLikeUrl('example.com:65535')).toBe(true);
    expect(rust.looksLikeUrl('example.com:65536')).toBe(false);
    expect(rust.looksLikeUrl('example.com:99999')).toBe(false);
    expect(rust.looksLikeUrl('example.com:-1')).toBe(false);
  });

  it('IPv4 octet bounds 255/256 and malformed IPv4 forms', () => {
    expect(rust.looksLikeUrl('255.255.255.255')).toBe(true);
    expect(rust.looksLikeUrl('256.0.0.1')).toBe(false);
    expect(rust.looksLikeUrl('1.2.3.256')).toBe(false);
    expect(rust.looksLikeUrl('1.2.3')).toBe(false);
    expect(rust.looksLikeUrl('1.2.3.4.5')).toBe(false);
    expect(rust.looksLikeUrl('01.2.3.4')).toBe(true); // leading zeros: parity with TS regex behaviour
    expect(rust.looksLikeUrl('0.0.0.0')).toBe(true);
  });

  it('host label shape boundaries', () => {
    expect(rust.looksLikeUrl('a.b')).toBe(false); // TLD too short
    expect(rust.looksLikeUrl('a.bc')).toBe(true);
    expect(rust.looksLikeUrl('-example.com')).toBe(false);
    expect(rust.looksLikeUrl('example-.com')).toBe(true); // single-word trailing hyphen: TS regex exception
    expect(rust.looksLikeUrl('exa_mple.com')).toBe(false);
    expect(rust.looksLikeUrl('a..com')).toBe(false);
    expect(rust.looksLikeUrl('.example.com')).toBe(false);
    expect(rust.looksLikeUrl('example.com.')).toBe(false);
  });

  it('domainOf normalizes case/port and returns null for garbage', () => {
    expect(rust.domainOf('HTTPS://EXAMPLE.COM:443/path?q=1')).toBe('example.com');
    expect(rust.domainOf('http://sub.example.co.uk:8080/')).toBe('example.co.uk'); // registrable domain (eTLD+1), not full host
    expect(rust.domainOf('not a url')).toBe(''); // N-API returns empty string for unparseable input
    expect(rust.domainOf('')).toBe('');
  });
});
