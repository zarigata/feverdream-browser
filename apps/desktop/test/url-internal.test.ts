import { describe, expect, it } from 'vitest';
import { isInternalUrl, logicalInternalUrl, normalizeNavUrl, resolveAddress, searchUrlFor } from '../src/shared/url';

const SHELL = 'feverdream://internal/index.internal.html?url=';

describe('internal URL helpers', () => {
  it('recognises logical feverdream:// page URLs', () => {
    expect(isInternalUrl('feverdream://settings')).toBe(true);
    expect(isInternalUrl('feverdream://newtab')).toBe(true);
    expect(isInternalUrl('feverdream://nope')).toBe(false);
    expect(isInternalUrl('https://example.com')).toBe(false);
  });

  it('recognises the internal shell document carrying a logical url param', () => {
    expect(isInternalUrl(`${SHELL}${encodeURIComponent('feverdream://passwords')}&windowId=w1`)).toBe(true);
    expect(isInternalUrl(`${SHELL}${encodeURIComponent('feverdream://history')}`)).toBe(true);
    expect(isInternalUrl('feverdream://internal/index.internal.html')).toBe(false);
    expect(isInternalUrl('feverdream://internal/index.internal.html?url=https%3A%2F%2Fexample.com')).toBe(false);
  });

  it('maps shell documents back to the logical page URL and title page', () => {
    const logical = logicalInternalUrl(`${SHELL}${encodeURIComponent('feverdream://downloads')}&windowId=w1`);
    expect(logical).toEqual({ page: 'downloads', url: 'feverdream://downloads' });
    expect(logicalInternalUrl('feverdream://passwords')).toEqual({ page: 'passwords', url: 'feverdream://passwords' });
    expect(logicalInternalUrl('feverdream://internal/index.internal.html')).toBeNull();
    expect(logicalInternalUrl('https://example.com')).toBeNull();
    expect(logicalInternalUrl('feverdream://internal/assets/x.js')).toBeNull();
  });

  it('keeps normalized internal URLs intact', () => {
    expect(normalizeNavUrl('feverdream:settings')).toBe('feverdream://settings');
    expect(normalizeNavUrl('feverdream://history')).toBe('feverdream://history');
  });

  it('preserves query and hash on internal deep links', () => {
    expect(normalizeNavUrl('feverdream://settings#shields')).toBe('feverdream://settings#shields');
    expect(normalizeNavUrl('feverdream://settings#advanced')).toBe('feverdream://settings#advanced');
    expect(normalizeNavUrl('feverdream:settings#appearance')).toBe('feverdream://settings#appearance');
    expect(normalizeNavUrl('feverdream://settings?tab=privacy#shields')).toBe('feverdream://settings?tab=privacy#shields');
    expect(logicalInternalUrl(`${SHELL}${encodeURIComponent('feverdream://settings#shields')}`)).toEqual({
      page: 'settings',
      url: 'feverdream://settings#shields',
    });
  });
});

describe('navigation policy', () => {
  it('blocks script and local-file schemes while allowing web/internal/about', async () => {
    const { isBlockedNav, sanitizeNavUrl } = await import('../src/main/url-policy');
    expect(isBlockedNav('javascript:alert(1)')).toBe(true);
    expect(isBlockedNav('file:///etc/passwd')).toBe(true);
    expect(isBlockedNav('feverdream://newtab')).toBe(false);
    expect(isBlockedNav('https://example.com')).toBe(false);
    expect(isBlockedNav('about:blank')).toBe(false);
    expect(sanitizeNavUrl('file:///etc/hosts')).toBe('about:blank');
  });
});

describe('search engine resolution', () => {
  it('substitutes the documented %s placeholder and keeps {query} compatible', () => {
    const settings = { searchEngineId: 'custom', customSearchUrl: 'https://example.test/search?q=%s' };
    expect(searchUrlFor('two words', settings)).toBe('https://example.test/search?q=two%20words');
    expect(searchUrlFor('two words', { searchEngineId: 'custom', customSearchUrl: 'https://example.test/s?q={query}' })).toBe('https://example.test/s?q=two%20words');
    expect(searchUrlFor('two words', { searchEngineId: 'custom', customSearchUrl: 'https://example.test/s?q=' })).toBe('https://example.test/s?q=two%20words');
  });

  it('resolves built-in engines and keeps unknown engine ids on the default', () => {
    expect(resolveAddress('privacy browser', { searchEngineId: 'duckduckgo', customSearchUrl: '', homepage: 'feverdream://newtab' })).toEqual({
      url: 'https://duckduckgo.com/?q=privacy%20browser',
      isSearch: true,
    });
    expect(resolveAddress('privacy browser', { searchEngineId: 'feverdream', customSearchUrl: '', homepage: 'feverdream://newtab' }).url).toBe('https://www.feverdream.dev/search?q=privacy%20browser');
  });
});
