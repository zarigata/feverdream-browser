import { describe, expect, it } from 'vitest';
import { cleanSidebarUrl } from '../src/main/sidebar';

describe('cleanSidebarUrl canonicalization', () => {
  it('lowercases scheme+host and adds trailing slash', () => {
    expect(cleanSidebarUrl('HTTPS://EXAMPLE.COM')).toBe('https://example.com/');
  });
  it('strips default ports, keeps non-default', () => {
    expect(cleanSidebarUrl('https://example.com:443/')).toBe('https://example.com/');
    expect(cleanSidebarUrl('http://example.com:80/')).toBe('http://example.com/');
    expect(cleanSidebarUrl('http://example.com:8080/')).toBe('http://example.com:8080/');
  });
  it('preserves path, query, hash', () => {
    expect(cleanSidebarUrl('https://example.com/App?x=1#frag')).toBe('https://example.com/App?x=1#frag');
  });
  it('rejects non-http(s) and malformed input', () => {
    expect(cleanSidebarUrl('feverdream://settings')).toBe('');
    expect(cleanSidebarUrl('javascript:alert(1)')).toBe('');
    expect(cleanSidebarUrl('example.com')).toBe('');
    expect(cleanSidebarUrl('')).toBe('');
    expect(cleanSidebarUrl(42 as never)).toBe('');
    expect(cleanSidebarUrl('https://')).toBe('');
  });
  it('trims surrounding whitespace', () => {
    expect(cleanSidebarUrl('  https://example.com/  ')).toBe('https://example.com/');
  });
});
