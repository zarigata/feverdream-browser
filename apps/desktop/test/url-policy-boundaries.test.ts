import { describe, it, expect } from 'vitest';
import { isBlockedNav, isExternalProtocol, sanitizeNavUrl, securityForUrl } from '../src/main/url-policy';

describe('url-policy: navigation blocking and security classification', () => {
  it('hard-blocked schemes never navigate; external protocols defer to shell', () => {
    for (const bad of ['javascript:alert(1)', 'vbscript:x', 'file:///etc/passwd', 'FILE:///etc/passwd']) {
      expect(isBlockedNav(bad), bad).toBe(true);
      expect(sanitizeNavUrl(bad)).toBe('about:blank');
    }
    for (const ext of ['mailto:a@b.com', 'tel:+123', 'magnet:?xt=urn:btih:x', 'spotify:track:x']) {
      expect(isExternalProtocol(ext), ext).toBe(true);
      expect(isBlockedNav(ext), ext).toBe(true);
    }
    expect(isBlockedNav('https://example.com/')).toBe(false);
    expect(isBlockedNav('not a url')).toBe(true);
  });

  it('internal assets and malformed internal URLs blocked; known/unknown pages allowed', () => {
    // Shell document is not an asset (isAsset=false); it carries the logical
    // page in ?url= and is loaded by design. Only /assets/* and favicon.* are.
    expect(isBlockedNav('feverdream://internal/index.internal.html?url=x')).toBe(false);
    expect(isBlockedNav('feverdream://internal/assets/app.js')).toBe(true);
    expect(isBlockedNav('feverdream://settings')).toBe(false);
    expect(isBlockedNav('feverdream://unknown-page')).toBe(false);
    expect(isBlockedNav('feverdream:garbage')).toBe(true); // no '://' — parseInternalUrl returns null
  });

  it('securityForUrl: secure/insecure/internal/unknown classification', () => {
    expect(securityForUrl('https://example.com/')).toBe('secure');
    expect(securityForUrl('wss://example.com/')).toBe('secure');
    expect(securityForUrl('http://example.com/')).toBe('insecure');
    expect(securityForUrl('ws://example.com/')).toBe('insecure');
    expect(securityForUrl('about:blank')).toBe('secure');
    expect(securityForUrl('feverdream://settings')).toBe('internal');
    expect(securityForUrl('data:text/html,<h1>x</h1>')).toBe('unknown');
    expect(securityForUrl('blob:https://example.com/1')).toBe('unknown');
    expect(securityForUrl('')).toBe('unknown');
    expect(securityForUrl('not a url')).toBe('unknown');
  });
});
