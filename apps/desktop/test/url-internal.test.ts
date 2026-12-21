import { describe, expect, it } from 'vitest';
import { domainOf, isInternalUrl, logicalInternalUrl, normalizeNavUrl, resolveAddress, searchUrlFor } from '../src/shared/url';

const SHELL = 'feverdream://internal/index.internal.html?url=';

describe('searchUrlFor placeholders', () => {
  it('replaces every %s / {query} occurrence', () => {
    expect(searchUrlFor('test', { searchEngineId: 'custom', customSearchUrl: 'https://ex.com/?q=%s&page=%s' }))
      .toBe('https://ex.com/?q=test&page=test');
    expect(searchUrlFor('test', { searchEngineId: 'custom', customSearchUrl: 'https://ex.com/{query}/{query}' }))
      .toBe('https://ex.com/test/test');
  });
  it('encodes hostile queries (&, #, %s)', () => {
    expect(searchUrlFor('a & b # c')).toBe('https://www.feverdream.dev/search?q=a%20%26%20b%20%23%20c');
    expect(searchUrlFor('%s', { searchEngineId: 'custom', customSearchUrl: 'https://ex.com/?q=%s' }))
      .toBe('https://ex.com/?q=%25s');
  });
});

describe('resolveAddress validAuthority edges', () => {
  const kind = (u: string) => (resolveAddress(u).url.includes('/search?') ? 'search' : 'direct');
  it('rejects broken IPv6 authorities, accepts valid ones', () => {
    expect(kind('http://[::1')).toBe('search');
    expect(kind('http://[::1]:99999/')).toBe('search');
    expect(kind('http://[::1]:abc/')).toBe('search');
    expect(kind('http://[::1]garbage/')).toBe('search');
    expect(kind('http://[::1]/')).toBe('direct');
    expect(kind('http://[::1]:3000/')).toBe('direct');
  });
  it('rejects non-decimal ports (hex, float, empty)', () => {
    expect(kind('http://example.com:0x50/')).toBe('search');
    expect(kind('http://example.com:80.5/')).toBe('search');
    expect(kind('http://example.com:/')).toBe('search');
    expect(kind('http://example.com:80/')).toBe('direct');
  });
});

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
    expect(normalizeNavUrl('localhost:abc').startsWith('https://www.feverdream.dev/search')).toBe(true);
    expect(normalizeNavUrl('javascript:alert(1)').startsWith('https://www.feverdream.dev/search')).toBe(true);
    expect(normalizeNavUrl('https://example.com')).toBe('https://example.com');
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

describe('address parsing bounds', () => {
  it('rejects out-of-range IPv4 octets and non-numeric ports as searches', () => {
    expect(resolveAddress('999.999.999.999').isSearch).toBe(true);
    expect(resolveAddress('256.1.1.1').isSearch).toBe(true);
    expect(resolveAddress('255.255.255.255')).toEqual({ url: 'http://255.255.255.255', isSearch: false });
    expect(resolveAddress('example.com:abc').isSearch).toBe(true);
    expect(resolveAddress('example.com:99999').isSearch).toBe(true);
    expect(resolveAddress('example.com:65535').isSearch).toBe(false);
    expect(resolveAddress('localhost:abc').isSearch).toBe(true);
    expect(resolveAddress('intranet:abc').isSearch).toBe(true);
    expect(resolveAddress('https://example.com/x').isSearch).toBe(false);
    expect(resolveAddress('localhost:0').isSearch).toBe(true);
    expect(resolveAddress('localhost:8080')).toEqual({ url: 'http://localhost:8080', isSearch: false });
  });
  it('does not treat bare TLDs or empty-label hosts as URLs', () => {
    expect(resolveAddress('co.uk').isSearch).toBe(true);
    expect(resolveAddress('example..com').isSearch).toBe(true);
    expect(resolveAddress('-example.com').isSearch).toBe(true);
  });
});

it('never navigates to dangerous schemes from the omnibox', () => {
    expect(resolveAddress('file:///etc/passwd').isSearch).toBe(true);
    expect(resolveAddress('javascript:alert(1)').isSearch).toBe(true);
    expect(resolveAddress('vbscript:msgbox').isSearch).toBe(true);
    expect(resolveAddress('data:text/html,<script>alert(1)</script>').isSearch).toBe(true);
    expect(resolveAddress('https://example.com').isSearch).toBe(false);
  });

describe('domainOf', () => {
  it('keeps IPs, localhost and single-label hosts intact', () => {
    expect(domainOf('http://127.0.0.1:8000/')).toBe('127.0.0.1');
    expect(domainOf('http://10.0.0.5/')).toBe('10.0.0.5');
    expect(domainOf('http://localhost:3000/')).toBe('localhost');
    expect(domainOf('http://intranet/')).toBe('intranet');
  });
  it('uses eTLD+1 for real hosts', () => {
    expect(domainOf('https://example.com./')).toBe('example.com');
    expect(domainOf('https://sub.example.co.uk./x')).toBe('example.co.uk');
    expect(domainOf('https://sub.example.co.uk/x')).toBe('example.co.uk');
    expect(domainOf('https://www.example.com/x')).toBe('example.com');
  });
});

describe('internal CSP', () => {
  it('locks scripts to self/feverdream and drops unsafe-eval', async () => {
    const { INTERNAL_DOC_CSP } = await import('../src/shared/csp');
    expect(INTERNAL_DOC_CSP).toContain("script-src 'self' feverdream:");
    expect(INTERNAL_DOC_CSP).not.toContain('unsafe-eval');
    expect(INTERNAL_DOC_CSP).toContain("object-src 'none'");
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
