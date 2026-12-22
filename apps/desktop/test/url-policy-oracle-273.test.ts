import { describe, it, expect } from 'vitest';
import { isBlockedNav, isExternalProtocol, sanitizeNavUrl, securityForUrl } from '../src/main/url-policy';

describe('url-policy oracle 273', () => {
  it('hard-blocked schemes: javascript/vbscript/file, case-insensitive, smuggled whitespace', () => {
    for (const u of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'vbscript:x', 'file:///etc/passwd', '  javascript:alert(1)']) {
      expect(isBlockedNav(u), u).toBe(true);
    }
    expect(sanitizeNavUrl('javascript:alert(1)')).toBe('about:blank');
  });

  it('external protocols blocked as nav but allowed via isExternalProtocol', () => {
    for (const u of ['mailto:a@b.c', 'tel:+123', 'magnet:?xt=urn:btih:abc', 'spotify:track:1']) {
      expect(isExternalProtocol(u), u).toBe(true);
      expect(isBlockedNav(u), u).toBe(true);
    }
    expect(isExternalProtocol('https://example.com')).toBe(false);
    expect(isExternalProtocol('not a url')).toBe(false);
  });

  it('allowed: http/https/data/blob/about', () => {
    for (const u of ['https://example.com', 'http://example.com', 'data:text/html,<h1>x</h1>', 'blob:https://example.com/abc', 'about:blank']) {
      expect(isBlockedNav(u), u).toBe(false);
      expect(sanitizeNavUrl(u)).toBe(u);
    }
  });

  it('invalid input blocked; empty blocked', () => {
    expect(isBlockedNav('')).toBe(true);
    expect(isBlockedNav('not a url')).toBe(true);
    expect(isBlockedNav('http://')).toBe(true);
  });

  it('securityForUrl oracle: https/wss secure, http/ws insecure, internal, data unknown', () => {
    expect(securityForUrl('https://example.com')).toBe('secure');
    expect(securityForUrl('wss://example.com')).toBe('secure');
    expect(securityForUrl('http://example.com')).toBe('insecure');
    expect(securityForUrl('ws://example.com')).toBe('insecure');
    expect(securityForUrl('feverdream://settings')).toBe('internal');
    expect(securityForUrl('data:text/html,x')).toBe('unknown');
    expect(securityForUrl('blob:https://example.com/x')).toBe('unknown');
    expect(securityForUrl('about:blank')).toBe('secure');
    expect(securityForUrl('')).toBe('unknown');
    expect(securityForUrl('garbage')).toBe('unknown');
  });
});
