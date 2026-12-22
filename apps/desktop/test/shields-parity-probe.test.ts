import { describe, it, expect } from 'vitest';

const rust = require('../../../native/core/index.cjs') as {
  mapResourceType: (t: string | null) => string;
  normalizeOrigin: (s: string | null) => string;
  isSameSite: (a: string, b: string) => boolean;
  categorize: (key: string | null, name: string | null, filterText: string, requestType: string) => string;
};

// Independent oracles transcribed from apps/desktop/src/main/shields.ts.
const ELECTRON_TYPES = new Set(['mainFrame', 'subFrame', 'stylesheet', 'script', 'image', 'font', 'object', 'xhr', 'ping', 'cspReport', 'media', 'webSocket', 'other']);
function mapResourceTypeTs(type: string | undefined): string {
  if (type && ELECTRON_TYPES.has(type)) return type;
  switch ((type || 'other').toLowerCase()) {
    case 'document': case 'main_frame': case 'mainframe': return 'mainFrame';
    case 'sub_frame': case 'subframe': case 'iframe': return 'subFrame';
    case 'xmlhttprequest': case 'fetch': case 'xhr': return 'xhr';
    case 'websocket': case 'websocket': return 'webSocket';
    case 'csp_report': case 'cspreport': return 'cspReport';
    default: return 'other';
  }
}
function normalizeOriginTs(input: string | undefined): string {
  if (!input) return '';
  try {
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(input) ? input : `https://${input}`;
    const u = new URL(withScheme);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return u.origin;
  } catch { return ''; }
}
function categorizeTs(key: string | null, name: string | null, line: string, requestType: string): string {
  if (key !== null || name !== null) {
    const k = `${key ?? 'undefined'} ${name ?? 'undefined'}`.toLowerCase();
    if (/advert|\bad\b|\bads\b/.test(k)) return 'ads';
    return 'trackers';
  }
  const l = line.toLowerCase();
  if (/doubleclick|googlesyndication|adsystem|adservice|adnxs|advert|\/ad[sbv]?[\d/_-]|(^|[^a-z])ads?([^a-z]|$)|banner|sponsor|promo/.test(l)) return 'ads';
  return requestType === 'script' ? 'scripts' : 'trackers';
}

describe('shields parity: mapResourceType', () => {
  it('agrees on Electron pass-through, aliases and unknown types', () => {
    const cases: Array<string | null> = ['mainFrame', 'subFrame', 'script', 'xhr', 'webSocket', 'cspReport', 'other',
      'document', 'MAINFRAME', 'main_frame', 'iframe', 'fetch', 'xmlhttprequest', 'websocket', 'csp_report',
      'eventsSource', 'manifest', 'prefetch', 'preflight', 'bogus', '', null];
    for (const t of cases) expect(rust.mapResourceType(t), String(t)).toBe(mapResourceTypeTs(t ?? undefined));
  });
});

describe('shields parity: normalizeOrigin', () => {
  it('agrees on bare hosts, explicit schemes, ports, paths and junk', () => {
    const cases: Array<string | null> = ['example.com', 'sub.example.com:8080/path?q=1', 'http://example.com:8080/x',
      'https://example.com/', 'ftp://example.com/', 'example.com.', 'EXAMPLE.COM', 'garbage url', '', null, '1.2.3.4:3000'];
    for (const s of cases) expect(rust.normalizeOrigin(s), String(s)).toBe(normalizeOriginTs(s ?? undefined));
  });
});

describe('shields parity: isSameSite', () => {
  it('agrees on subdomains, two-level suffixes, IPs and empties', () => {
    const pairs: Array<[string, string]> = [
      ['example.com', 'example.com'], ['sub.example.com', 'other.example.com'],
      ['example.com', 'other.com'], ['', 'example.com'], ['a.example.co.uk', 'b.example.co.uk'],
      ['127.0.0.1', '127.0.0.1'], ['127.0.0.1', '127.0.0.2'], ['localhost', 'localhost'],
    ];
    for (const [a, b] of pairs) {
      const ts = !a || !b ? false : a === b || new URL(`https://${a}`).hostname === new URL(`https://${b}`).hostname || (() => {
        // oracle: domainOf heuristic reimplemented via Rust-free last-2-labels
        // check is only valid for the pairs above; use identity + same
        // last-2-labels rule which matches domainOf for these inputs.
        const dom = (h: string) => { const parts = h.split('.'); return parts.length >= 2 ? parts.slice(-2).join('.') : h; };
        return dom(new URL(`https://${a}`).hostname) === dom(new URL(`https://${b}`).hostname);
      })();
      expect(rust.isSameSite(a, b), `${a} ~ ${b}`).toBe(ts);
    }
  });
});

describe('shields parity: categorize', () => {
  it('metadata wins entirely (trackers even for script requests)', () => {
    expect(rust.categorize('advertising', 'Ads', '||doubleclick.net^', 'script')).toBe('ads');
    expect(rust.categorize('telemetry', 'Tracking', '||doubleclick.net^', 'script')).toBe('trackers');
    expect(rust.categorize('ad-block', 'Filters', '', 'image')).toBe('ads');
    expect(rust.categorize('analytics', 'Stats', '', 'image')).toBe('trackers');
  });

  it('metadata with only one side present matches TS undefined interpolation', () => {
    expect(rust.categorize('advertising', null, '', 'script')).toBe('ads');
    expect(rust.categorize(null, 'Ads', '', 'script')).toBe('ads');
    expect(rust.categorize('telemetry', null, '', 'script')).toBe('trackers');
  });

  it('filter-text fallback: markers, path segments, word boundaries', () => {
    const cases: Array<[string, string, string]> = [
      ['||ads.example^', 'image', 'ads'], ['||doubleclick.net^', 'image', 'ads'],
      ['||example.com/ads/1^', 'image', 'ads'], ['||example.com/ad-1^', 'image', 'ads'],
      ['||example.com/adv_2^', 'image', 'ads'], ['||example.com/asset/1^', 'image', 'trackers'],
      ['||example.com^', 'script', 'scripts'], ['||example.com^', 'image', 'trackers'],
      ['||load.example^', 'image', 'trackers'], ['||ads^', 'image', 'ads'],
      ['||banner.example^', 'image', 'ads'], ['||promo.example^', 'script', 'ads'],
    ];
    for (const [line, req, expected] of cases) {
      expect(categorizeTs(null, null, line, req), line).toBe(expected);
      expect(rust.categorize(null, null, line, req), line).toBe(expected);
    }
  });
});
