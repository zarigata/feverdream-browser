import { describe, expect, it } from 'vitest';
import { isSafeBookmarkUrl, bookmarkKey } from '../src/main/bookmarks';

describe('bookmark URL safety bypasses', () => {
  it('blocks dangerous schemes in any case', () => {
    for (const u of ['javascript:alert(1)', 'JAVASCRIPT:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,<script>', 'DATA:foo', 'file:///etc/passwd', 'FILE:///x', 'vbscript:x', 'place:foo']) {
      expect(isSafeBookmarkUrl(u), u).toBe(false);
    }
  });
  it('blocks leading-whitespace bypass', () => {
    expect(isSafeBookmarkUrl('  javascript:alert(1)')).toBe(false);
    expect(isSafeBookmarkUrl('\tjavascript:alert(1)')).toBe(false);
  });
  it('allows http/https and feverdream internal', () => {
    expect(isSafeBookmarkUrl('https://example.com/')).toBe(true);
    expect(isSafeBookmarkUrl('http://localhost:3000/')).toBe(true);
    expect(isSafeBookmarkUrl('feverdream://settings')).toBe(true);
  });
  it('rejects empty and non-string input', () => {
    expect(isSafeBookmarkUrl('')).toBe(false);
    expect(isSafeBookmarkUrl('   ')).toBe(false);
    expect(isSafeBookmarkUrl(42 as never)).toBe(false);
  });
  it('bookmarkKey returns null for dangerous schemes', () => {
    expect(bookmarkKey('javascript:alert(1)')).toBeNull();
    expect(bookmarkKey('feverdream://settings')).toBeNull();
  });
});
