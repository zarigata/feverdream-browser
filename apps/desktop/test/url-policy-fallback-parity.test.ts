import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let native: { isBlockedNav: (url: string) => boolean } | null = null;
try {
  native = require('../../../native/core/index.cjs');
} catch {
  native = null;
}

const describeNative = native ? describe : describe.skip;

// Seeded PRNG (mulberry32) — reproducible corpus.
function rng(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SCHEMES = [
  'https', 'http', 'javascript', 'vbscript', 'file', 'data', 'blob', 'about',
  'feverdream', 'mailto', 'tel', 'sms', 'magnet', 'webcal', 'irc', 'ircs',
  'spotify', 'steam', 'discord', 'slack', 'view-source', 'ws', 'wss',
  'chrome', 'electron', 'filesystem', 'ws2', '',
];
const PATHS = [
  'example.com/', 'example.com', '//example.com/', '///etc/passwd', '/etc/passwd',
  ':alert(1)', ':+123', '?xt=urn:btih:abc', 'settings', 'internal/assets/x.js',
  'internal/assets/js/index-abc123.js', 'unknown-page', 'assets/../secret',
  'assets/%2e%2e/secret', '', ' https://example.com/', 'exa mple.com',
];

function genCorpus(seed: number, n: number): string[] {
  const rand = rng(seed);
  const pick = <T,>(arr: T[]): T => arr[Math.floor(rand() * arr.length)];
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const scheme = pick(SCHEMES);
    const pathPart = pick(PATHS);
    let url = scheme ? `${scheme}:${pathPart}` : pathPart;
    // Vary case and surrounding whitespace — both engines must agree.
    const r = rand();
    if (r < 0.3) url = url.toUpperCase();
    else if (r < 0.45) url = `  ${url}`;
    else if (r < 0.55) url = `${url} `;
    else if (r < 0.62) url = ` \t${url}\n`;
    out.push(url);
  }
  return out;
}

describeNative('isBlockedNav: TS fallback vs Rust (fixed seed, forced fallback)', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.doMock('../src/main/rust-core', () => ({ rustCore: () => null }));
  });

  it('agrees on 500 seeded scheme/path/case/whitespace variants', async () => {
    const { isBlockedNav } = await import('../src/main/url-policy');
    const corpus = genCorpus(42, 500);
    const mismatches: Array<{ url: string; ts: boolean; rust: boolean }> = [];
    for (const url of corpus) {
      const ts = isBlockedNav(url);
      const rs = native!.isBlockedNav(url);
      if (ts !== rs) mismatches.push({ url, ts, rust: rs });
    }
    expect(mismatches, JSON.stringify(mismatches.slice(0, 10))).toEqual([]);
  });

  it('agrees on hand-picked boundary strings', async () => {
    const { isBlockedNav } = await import('../src/main/url-policy');
    const cases = [
      '', ' ', ':', '://', 'javascript:', 'JAVASCRIPT:alert(1)', ' javascript:alert(1)',
      'feverdream://', 'feverdream://settings', 'feverdream://internal/assets/x.js',
      'feverdream://assets/../secret', 'view-source:javascript:alert(1)',
      'view-source:https://example.com/', 'data:text/plain,hi', 'blob:https://example.com/1',
      'about:blank', 'http://exa mple.com', 'https://example.com/',
    ];
    for (const url of cases) {
      expect(isBlockedNav(url), `url=${JSON.stringify(url)}`).toBe(native!.isBlockedNav(url));
    }
  });
});
