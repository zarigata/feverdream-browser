import { describe, it, expect } from 'vitest';

const rust = require('../../../native/core/index.cjs') as {
  isBlockedNav: (url: string) => boolean;
  securityForUrl: (url: string) => string;
};

describe('Rust nav policy boundaries', () => {
  it('hard-blocked schemes block case-insensitively; data/blob stay allowed', () => {
    for (const u of ['javascript:alert(1)', 'JAVASCRIPT:alert(1)', 'vbscript:x', 'file:///etc/passwd', 'FILE:///etc/passwd', 'file://localhost/etc/passwd']) {
      expect(rust.isBlockedNav(u), u).toBe(true);
    }
    for (const u of ['data:text/html,hi', 'blob:https://example.com/abc', 'https://example.com/', 'http://localhost:8080/']) {
      expect(rust.isBlockedNav(u), u).toBe(false);
    }
  });

  it('external protocols block; no-scheme garbage blocks', () => {
    for (const u of ['mailto:a@b.c', 'MAILTO:a@b.c', 'tel:+123', 'magnet:?xt=urn:btih:x', 'spotify:track:1', 'steam://run/1']) {
      expect(rust.isBlockedNav(u), u).toBe(true);
    }
    for (const u of ['', 'not a url', '://missing-scheme', 'https//example.com']) {
      expect(rust.isBlockedNav(u), u).toBe(true);
    }
  });

  it('feverdream pages and unknown hosts allow; assets block (router 404s unknowns)', () => {
    expect(rust.isBlockedNav('feverdream://settings')).toBe(false);
    expect(rust.isBlockedNav('feverdream://newtab')).toBe(false);
    // is_blocked_nav only blocks internal ASSETS; any other feverdream:// host
    // is allowed at the nav boundary (the renderer router handles unknowns).
    expect(rust.isBlockedNav('feverdream://unknown-page')).toBe(false);
    expect(rust.isBlockedNav('feverdream://internal/assets/app.js')).toBe(true);
    expect(rust.isBlockedNav('feverdream://internal/favicon.ico')).toBe(true);
    expect(rust.isBlockedNav('feverdream://internal/')).toBe(false); // empty path -> newtab
  });

  it('securityForUrl: secure/insecure/internal/unknown at scheme boundaries', () => {
    expect(rust.securityForUrl('https://example.com/')).toBe('secure');
    expect(rust.securityForUrl('HTTPS://example.com/')).toBe('secure');
    expect(rust.securityForUrl('wss://example.com/')).toBe('secure');
    expect(rust.securityForUrl('about:blank')).toBe('secure');
    expect(rust.securityForUrl('http://example.com/')).toBe('insecure');
    expect(rust.securityForUrl('http://localhost:8080/')).toBe('insecure'); // loopback is not special-cased
    expect(rust.securityForUrl('ws://example.com/')).toBe('insecure');
    expect(rust.securityForUrl('feverdream://settings')).toBe('internal');
    expect(rust.securityForUrl('feverdream://internal/assets/app.js')).toBe('unknown'); // assets are not internal pages
    expect(rust.securityForUrl('')).toBe('unknown');
    expect(rust.securityForUrl('not a url')).toBe('unknown');
    expect(rust.securityForUrl('data:text/html,hi')).toBe('unknown');
    expect(rust.securityForUrl('ftp://example.com/')).toBe('unknown');
  });
});
