import { describe, it, expect } from 'vitest';
import { domainOf, formatAddressForDisplay, parseInternalUrl, isInternalUrl, hostnameOf } from '../src/shared/url';

describe('url helpers oracle 282', () => {
  it('domainOf: eTLD+1, two-level TLDs, IPs/localhost/single-label, trailing dot', () => {
    expect(domainOf('https://www.example.com/path')).toBe('example.com');
    expect(domainOf('https://a.b.c.example.co.uk/')).toBe('example.co.uk');
    expect(domainOf('https://sub.example.com.br')).toBe('example.com.br');
    expect(domainOf('https://example.com.br')).toBe('example.com.br'); // 2 parts incl two-level TLD stays whole
    expect(domainOf('https://127.0.0.1:8080/')).toBe('127.0.0.1');
    expect(domainOf('https://localhost:3000/')).toBe('localhost');
    expect(domainOf('https://intranet/')).toBe('intranet');
    expect(domainOf('https://example.com./')).toBe('example.com');
    expect(domainOf('not a url')).toBe('');
    expect(domainOf('https://sub.example.org')).toBe('example.org');
  });

  it('formatAddressForDisplay: https root strips www only', () => {
    expect(formatAddressForDisplay('https://www.example.com/')).toBe('example.com');
    expect(formatAddressForDisplay('https://www.example.com/path')).toBe('https://www.example.com/path');
    expect(formatAddressForDisplay('https://example.com/')).toBe('example.com');
    expect(formatAddressForDisplay('http://www.example.com/')).toBe('http://www.example.com/');
    expect(formatAddressForDisplay('https://www.example.com/?q=1')).toBe('https://www.example.com/?q=1');
    expect(formatAddressForDisplay('')).toBe('');
  });

  it('parseInternalUrl: asset vs page boundary, case-insensitive host', () => {
    expect(parseInternalUrl('feverdream://internal/assets/app.js')?.isAsset).toBe(true);
    expect(parseInternalUrl('feverdream://internal/favicon.ico')?.isAsset).toBe(true);
    expect(parseInternalUrl('feverdream://internal/favicon.svg')?.isAsset).toBe(true);
    expect(parseInternalUrl('feverdream://internal/index.html')?.isAsset).toBe(false);
    expect(parseInternalUrl('feverdream://settings')?.page).toBe('settings');
    expect(parseInternalUrl('feverdream://INTERNAL/assets/x.png')?.isAsset).toBe(true);
    expect(parseInternalUrl('https://example.com')).toBeNull();
    expect(isInternalUrl('feverdream://')).toBe(false); // empty host parses but is not an internal page
  });

  it('isInternalUrl: pages yes, assets and shell-with-external-url no', () => {
    expect(isInternalUrl('feverdream://settings')).toBe(true);
    expect(isInternalUrl('feverdream://internal/assets/app.js')).toBe(false);
    expect(isInternalUrl('feverdream://internal/index.html?url=feverdream://settings')).toBe(true);
    expect(isInternalUrl('feverdream://internal/index.html?url=https://example.com')).toBe(false);
    expect(isInternalUrl('https://example.com')).toBe(false);
  });

  it('hostnameOf lowercases and strips port via URL', () => {
    expect(hostnameOf('https://WWW.Example.COM:8443/x')).toBe('www.example.com');
    expect(hostnameOf('garbage')).toBe('');
  });
});
