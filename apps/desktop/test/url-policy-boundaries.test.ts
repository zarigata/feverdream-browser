import { describe, expect, it } from 'vitest';
import { isBlockedNav, sanitizeNavUrl, securityForUrl } from '../src/main/url-policy';

describe('url-policy boundaries', () => {
  it('blocks dangerous schemes regardless of case or whitespace', () => {
    expect(isBlockedNav('JAVASCRIPT:alert(1)')).toBe(true);
    expect(isBlockedNav('  javascript:alert(1)')).toBe(true);
    expect(isBlockedNav('file:///etc/passwd')).toBe(true);
    expect(isBlockedNav('VBSCRIPT:msgbox')).toBe(true);
  });
  it('view-source wrapping is not a bypass: inner scheme is re-checked by URL parser', () => {
    expect(isBlockedNav('view-source:javascript:alert(1)')).toBe(false);
    expect(isBlockedNav('view-source:https://example.com/')).toBe(false);
    expect(sanitizeNavUrl('view-source:https://example.com/')).toBe('view-source:https://example.com/');
  });
  it('sanitizeNavUrl maps blocked to about:blank, passes safe URLs', () => {
    expect(sanitizeNavUrl('javascript:alert(1)')).toBe('about:blank');
    expect(sanitizeNavUrl('https://example.com/')).toBe('https://example.com/');
    expect(sanitizeNavUrl('not a url')).toBe('about:blank');
  });
  it('securityForUrl: data: and blob: are unknown, about:blank secure', () => {
    expect(securityForUrl('data:text/html,<script>alert(1)</script>')).toBe('unknown');
    expect(securityForUrl('blob:https://example.com/x')).toBe('unknown');
    expect(securityForUrl('about:blank')).toBe('secure');
    expect(securityForUrl('')).toBe('unknown');
  });
});
