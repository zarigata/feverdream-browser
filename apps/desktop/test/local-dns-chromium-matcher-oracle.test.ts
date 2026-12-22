import { describe, it, expect } from 'vitest';
import { parseLocalDnsRules, toHostResolverRules, fitHostResolverRules, type LocalDnsRule } from '../src/shared/local-dns';

function mulberry32(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** base::MatchPattern: '*' = any run (incl. empty), '?' = one char. */
function matchPattern(text: string, pattern: string): boolean {
  const re = new RegExp('^' + pattern.split('').map((c) => (c === '*' ? '.*' : c === '?' ? '.' : c.replace(/[.+^${}()|[\]\\]/g, '\\$&'))).join('') + '$');
  return re.test(text);
}

/** Chromium HostMappingRules: parse "MAP pat repl" entries, first match wins; ^NOTFOUND -> blocked. */
function chromiumResolve(switchValue: string, host: string, port = 443): string | 'BLOCKED' | null {
  const rules = switchValue.split(/[,;]/).map((s) => s.trim()).filter(Boolean).map((r) => r.split(/\s+/));
  for (const [kind, pattern, replacement] of rules) {
    if (kind.toUpperCase() !== 'MAP') continue;
    if (!matchPattern(host, pattern) && !matchPattern(`${host}:${port}`, pattern)) continue;
    if (replacement === '^NOTFOUND') return 'BLOCKED';
    return replacement.replace(/^\[(.*)\]$/, '$1');
  }
  return null;
}

/** What the Local DNS card promises: exact host first, else the deepest matching *. rule. */
function intended(rules: LocalDnsRule[], host: string): string | 'BLOCKED' | null {
  const exact = rules.find((r) => r.host === host);
  const pick = exact ?? rules
    .filter((r) => r.host.startsWith('*.') && host.endsWith(r.host.slice(1)))
    .sort((a, b) => b.host.length - a.host.length)[0];
  if (!pick) return null;
  return pick.target === null ? 'BLOCKED' : pick.target;
}

describe('compiled switch under a Chromium matcher == Local DNS semantics (seed 41)', () => {
  const labels = ['a', 'b', 'cdn', 'ads', 'x-1', 'home'];
  const targets = ['0.0.0.0', '::', '10.0.0.1', '192.168.1.10', '::1', 'fe80::1', 'block'];
  it('400 seeded rule sets x 30 queries each agree, incl. nested wildcards, exact-over-wildcard and IPv6 targets', () => {
    const rnd = mulberry32(41);
    const pick = <T>(a: T[]) => a[Math.floor(rnd() * a.length)];
    const name = (depth: number) => Array.from({ length: depth }, () => pick(labels)).join('.') + '.test';
    for (let round = 0; round < 400; round++) {
      const lines: string[] = [];
      for (let i = 0; i < 1 + Math.floor(rnd() * 12); i++) {
        const host = (rnd() < 0.4 ? '*.' : '') + name(1 + Math.floor(rnd() * 3));
        const t = pick(targets);
        lines.push(t === 'block' ? `block ${host}` : `${t} ${host}`);
      }
      const { rules } = parseLocalDnsRules(lines.join('\n'));
      const sw = toHostResolverRules(rules);
      for (let q = 0; q < 30; q++) {
        const host = name(1 + Math.floor(rnd() * 4));
        const want = intended(rules, host);
        const got = chromiumResolve(sw, host);
        expect(got, `round ${round} host ${host}\n${lines.join('\n')}`).toBe(want);
      }
    }
  });

  it('budget truncation only ever removes rules: every surviving answer is the intended one or falls through to null', () => {
    const rnd = mulberry32(4141);
    const lines = Array.from({ length: 300 }, (_, i) => (i % 3 === 0 ? `block *.d${i % 7}.test` : `10.0.${i % 250}.1 h${i}.d${i % 7}.test`));
    const { rules } = parseLocalDnsRules(lines.join('\n'));
    const full = toHostResolverRules(rules);
    for (const budget of [0, 50, 1000, Math.floor(full.length / 2), full.length - 1, full.length]) {
      const sw = fitHostResolverRules(rules, budget).value;
      for (let q = 0; q < 200; q++) {
        const host = rnd() < 0.5 ? `h${Math.floor(rnd() * 320)}.d${Math.floor(rnd() * 8)}.test` : `zz.d${Math.floor(rnd() * 8)}.test`;
        const got = chromiumResolve(sw, host);
        const want = intended(rules, host);
        if (got !== null) expect(got, `budget ${budget} ${host}`).toBe(want);
      }
    }
  });
});
