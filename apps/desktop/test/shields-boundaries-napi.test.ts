import { describe, it, expect } from 'vitest';

const rust = require('../../../native/core/index.cjs') as {
  mapResourceType: (t: string | null) => string;
  normalizeOrigin: (input: string | null) => string;
  isSameSite: (a: string, b: string) => boolean;
  categorize: (key: string | null, name: string | null, filterText: string, requestType: string) => string;
};

describe('Rust shields boundaries via N-API', () => {
  it('mapResourceType passes canonical names through and normalizes aliases', () => {
    expect(rust.mapResourceType('mainFrame')).toBe('mainFrame');
    expect(rust.mapResourceType('script')).toBe('script');
    expect(rust.mapResourceType('document')).toBe('mainFrame');
    expect(rust.mapResourceType('main_frame')).toBe('mainFrame');
    expect(rust.mapResourceType('iframe')).toBe('subFrame');
    expect(rust.mapResourceType('fetch')).toBe('xhr');
    expect(rust.mapResourceType('XMLHttpRequest')).toBe('xhr');
    expect(rust.mapResourceType('WebSocket')).toBe('webSocket');
    expect(rust.mapResourceType('csp_report')).toBe('cspReport');
    expect(rust.mapResourceType('video')).toBe('other'); // not in Electron set, no alias
    expect(rust.mapResourceType(null)).toBe('other');
    expect(rust.mapResourceType('')).toBe('other');
  });

  it('normalizeOrigin: bare hosts gain https; non-http(s) and empty become empty', () => {
    expect(rust.normalizeOrigin('example.com')).toBe('https://example.com');
    expect(rust.normalizeOrigin('https://example.com:8443/path')).toBe('https://example.com:8443');
    expect(rust.normalizeOrigin('http://example.com/')).toBe('http://example.com');
    expect(rust.normalizeOrigin('ftp://example.com/')).toBe('');
    expect(rust.normalizeOrigin('feverdream://settings')).toBe('');
    expect(rust.normalizeOrigin('')).toBe('');
    expect(rust.normalizeOrigin(null)).toBe('');
    expect(rust.normalizeOrigin('not a url')).toBe('');
  });

  it('isSameSite: exact match and same eTLD+1; different or empty fail', () => {
    expect(rust.isSameSite('example.com', 'example.com')).toBe(true);
    expect(rust.isSameSite('sub.example.com', 'example.com')).toBe(true);
    expect(rust.isSameSite('sub.a.co.uk', 'a.co.uk')).toBe(true); // same registrable domain
    expect(rust.isSameSite('a.co.uk', 'b.co.uk')).toBe(false); // different registrable domains
    expect(rust.isSameSite('example.com', 'other.com')).toBe(false);
    expect(rust.isSameSite('', 'example.com')).toBe(false);
    expect(rust.isSameSite('example.com', '')).toBe(false);
    expect(rust.isSameSite('sub.example.com', 'sub.other.com')).toBe(false);
  });

  it('categorize: metadata precedence, ad markers, path segments, script fallback', () => {
    expect(rust.categorize('adblock', 'advertising', '||x^', 'script')).toBe('ads');
    expect(rust.categorize('tracker', 'tracking', '||x^', 'script')).toBe('trackers');
    expect(rust.categorize(null, null, '||doubleclick.net^', 'script')).toBe('ads');
    expect(rust.categorize(null, null, '||example.com/ad1^', 'image')).toBe('ads');
    expect(rust.categorize(null, null, '||example.com/ads/1^', 'image')).toBe('ads');
    expect(rust.categorize(null, null, '||example.com/bad^', 'image')).toBe('trackers'); // /bad is not an ad segment
    expect(rust.categorize(null, null, '||example.com/script.js^', 'script')).toBe('scripts');
    expect(rust.categorize(null, null, '||example.com/style.css^', 'stylesheet')).toBe('trackers');
  });
});
