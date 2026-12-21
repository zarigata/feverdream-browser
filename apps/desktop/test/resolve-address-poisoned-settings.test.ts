import { describe, expect, it } from 'vitest';
import { resolveAddress } from '../src/shared/url';

describe('resolveAddress with poisoned settings', () => {
  it('unknown searchEngineId does not throw on search fallback', () => {
    const result = resolveAddress('hello world', { searchEngineId: 'nope' as never, customSearchUrl: '', homepage: 'feverdream://newtab' });
    expect(result.isSearch).toBe(true);
    expect(result.url).toContain('hello');
  });
  it('customSearchUrl with %s placeholder is used', () => {
    const result = resolveAddress('cats', { searchEngineId: 'custom', customSearchUrl: 'https://search.example/?q=%s', homepage: '' });
    expect(result.url).toBe('https://search.example/?q=cats');
  });
  it('no settings at all still resolves a host', () => {
    expect(resolveAddress('example.com').url).toBe('https://example.com');
  });
});
