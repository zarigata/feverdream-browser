import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let native: {
  securityForUrl: (url: string) => string;
  historyKey: (raw: string) => string | null;
} | null = null;
try {
  native = require('../../../native/core/index.cjs');
} catch {
  native = null;
}

const describeNative = native ? describe : describe.skip;

function rng(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const URLS = [
  'https://example.com/', 'http://example.com/', 'https://EXAMPLE.COM/Path?Q=1#Frag',
  'HTTPS://example.com:443/', 'http://example.com:80/', 'https://example.com:8443/',
  'https://example.com:80/', 'http://example.com:443/', 'https://example.com',
  'https://example.com:0/', 'https://example.com:65535/', 'https://example.com:65536/',
  'https://example.com:99999/', 'wss://example.com/socket', 'ws://example.com/socket',
  'data:text/plain,hi', 'blob:https://example.com/1', 'about:blank', 'about:',
  'feverdream://settings', 'feverdream://newtab', 'feverdream://unknown-page',
  'feverdream://', 'javascript:alert(1)', 'file:///etc/passwd', 'mailto:a@b.c',
  '', '   ', 'garbage', 'https://exa mple.com', 'https://user:pass@example.com/',
  'http://127.0.0.1:3000/x', 'https://[::1]/', 'https://example.com/%20',
];

describeNative('fallback parity: securityForUrl + historyKey (forced TS fallback)', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.doMock('../src/main/rust-core', () => ({ rustCore: () => null }));
  });

  it('securityForUrl: TS fallback == Rust on all curated + seeded variants', async () => {
    const { securityForUrl } = await import('../src/main/url-policy');
    const rand = rng(7);
    const corpus = new Set(URLS);
    const schemes = ['https', 'http', 'wss', 'ws', 'data', 'about', 'feverdream', 'javascript', 'file', ''];
    for (let i = 0; i < 200; i++) {
      const s = schemes[Math.floor(rand() * schemes.length)];
      corpus.add(`${s}:${['example.com/', 'settings', 'blank', ''][Math.floor(rand() * 4)]}`);
    }
    const mismatches = [...corpus].filter(
      (u) => securityForUrl(u) !== native!.securityForUrl(u),
    );
    expect(mismatches, JSON.stringify(mismatches)).toEqual([]);
  });

  it('historyKey: TS fallback == Rust on all curated + seeded variants', async () => {
    const { historyKey } = await import('../src/main/history');
    const rand = rng(13);
    const corpus = new Set(URLS);
    const ports = ['', ':80', ':443', ':0', ':65535', ':65536', ':8443'];
    for (let i = 0; i < 200; i++) {
      const scheme = rand() < 0.5 ? 'https' : 'http';
      const host = ['example.com', 'EXAMPLE.COM', 'sub.example.co.uk'][Math.floor(rand() * 3)];
      const port = ports[Math.floor(rand() * ports.length)];
      corpus.add(`${scheme}://${host}${port}/p${i}?q=${i}#h${i}`);
    }
    const mismatches = [...corpus].filter(
      (u) => historyKey(u) !== native!.historyKey(u),
    );
    expect(mismatches, JSON.stringify(mismatches)).toEqual([]);
  });
});
