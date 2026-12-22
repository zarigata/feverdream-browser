import { describe, it, expect } from 'vitest';
import { parseLocalDnsRules, toHostResolverRules, MAX_LOCAL_DNS_RULES as M } from '../src/shared/local-dns';

// Boundary probe (variation 107) at M-1 / M / M+1 against an independent model; the
// counts matched, but parsing stops at the limit with one error, so Settings read
// "1 skipped" for 100 dropped hosts without saying later lines were ignored.
const lines = (n: number) => Array.from({ length: n }, (_, i) => `10.0.0.1 h${i}.lan`).join('\n');

describe('local DNS rule limit', () => {
  it.each([[M - 1, M - 1, 0], [M, M, 0], [M + 1, M, 1], [M + 100, M, 1]])('%i hosts -> %i rules, %i limit error', (n, kept, errs) => {
    const p = parseLocalDnsRules(lines(n));
    expect(p.rules.length).toBe(kept);
    expect(p.rules.at(-1)?.host).toBe(`h${kept - 1}.lan`);
    expect(toHostResolverRules(p.rules).split(', ').length).toBe(kept);
    expect(p.errors.length).toBe(errs);
  });
  it('the limit error says later hosts are ignored, like the text limit', () => {
    expect(parseLocalDnsRules(lines(M + 100)).errors).toEqual([{ line: M + 1, reason: `rule limit (${M}) reached; this and later hosts ignored` }]);
  });
  it('a multi-host line crossing the limit keeps the hosts that fit', () => {
    const p = parseLocalDnsRules(`${lines(M - 1)}\n10.0.0.1 a.lan b.lan c.lan`);
    expect(p.rules.at(-1)?.host).toBe('a.lan');
    expect(p.errors).toEqual([{ line: M, reason: `rule limit (${M}) reached; this and later hosts ignored` }]);
  });
});
