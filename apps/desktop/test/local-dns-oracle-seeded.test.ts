import { describe, it, expect } from 'vitest';
import { parseLocalDnsRules, toHostResolverRules, NOT_FOUND } from '../src/shared/local-dns';
import { SYNC_SETTINGS_KEYS } from '../src/main/sync';

// mulberry32: recorded seeds make failures replayable.
const rng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** Chromium HostMappingRules: first MAP whose pattern glob-matches the host wins. */
function chromiumResolve(switchValue: string, host: string): string | null {
  for (const rule of switchValue.split(',').map((s) => s.trim()).filter(Boolean)) {
    const [, pattern, target] = rule.split(/\s+/);
    const re = new RegExp('^' + pattern.split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$');
    if (re.test(host)) return target;
  }
  return null;
}

/** Intended semantics: exact host beats wildcards; the longest wildcard suffix wins; first-listed wins ties. */
function intended(lines: [string, string][], host: string): string | null {
  const seen = new Set<string>();
  let best: { len: number; target: string } | null = null;
  for (const [h, t] of lines) {
    if (seen.has(h)) continue;
    seen.add(h);
    const target = t === 'block' ? NOT_FOUND : t.includes(':') ? `[${t}]` : t;
    if (h === host) return target;
    if (h.startsWith('*.') && host.endsWith(h.slice(1)) && (!best || h.length > best.len)) best = { len: h.length, target };
  }
  return best?.target ?? null;
}

describe('local DNS compiled order vs Chromium first-match (seeded oracle)', () => {
  const labels = ['a', 'b', 'cdn', 'ads', 'x'];
  const tlds = ['test', 'example.com'];
  const targets = ['block', '10.0.0.1', '10.0.0.2', '::1', '0.0.0.0'];
  for (const seed of [1, 7, 42, 2026, 31337]) {
    it(`seed ${seed}: 200 rule sets x 30 hosts agree`, () => {
      const r = rng(seed);
      const pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)];
      const name = () => Array.from({ length: Math.floor(r() * 3) }, () => pick(labels)).concat(pick(tlds)).join('.');
      for (let round = 0; round < 200; round++) {
        const lines: [string, string][] = Array.from({ length: 1 + Math.floor(r() * 8) }, () => [(r() < 0.5 ? '*.' : '') + name(), pick(targets)]);
        const text = lines.map(([h, t]) => (t === 'block' ? `block ${h}` : `${t} ${h}`)).join('\n');
        const norm = lines.map(([h, t]) => [h, t === '0.0.0.0' ? 'block' : t] as [string, string]);
        const sw = toHostResolverRules(parseLocalDnsRules(text).rules);
        for (let q = 0; q < 30; q++) {
          const host = name();
          expect(chromiumResolve(sw, host), `seed=${seed} round=${round} host=${host}\n${text}\n${sw}`).toBe(intended(norm, host));
        }
      }
    });
  }
});

describe('settings sync allowlist', () => {
  it('never carries local resolver rules or strict mode', () => {
    for (const k of ['localDnsEnabled', 'localDnsRules', 'dohStrict'] as const) expect(SYNC_SETTINGS_KEYS).not.toContain(k);
  });
});
