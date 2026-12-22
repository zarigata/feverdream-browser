import { describe, it, expect } from 'vitest';
import { parseLocalDnsRules, toHostResolverRules, fitHostResolverRules, hostResolverRulesBudget, MAX_LOCAL_DNS_RULES } from '../src/shared/local-dns';

const rules = (n: number) => parseLocalDnsRules(Array.from({ length: n }, (_, i) => `0.0.0.0 h${i}.example.com`).join('\n')).rules;

describe('host-resolver-rules size budget (switch is copied to the network process command line)', () => {
  it('platform budgets stay under OS argument limits', () => {
    expect(hostResolverRulesBudget('win32')).toBeLessThanOrEqual(24_000);
    expect(hostResolverRulesBudget('linux')).toBeLessThan(131_072);
    expect(hostResolverRulesBudget('darwin')).toBeLessThan(1_048_576);
  });

  it('budget boundary -1 / 0 / +1: everything kept only when the full switch fits', () => {
    const rs = rules(50);
    const full = toHostResolverRules(rs);
    expect(fitHostResolverRules(rs, full.length + 1)).toEqual({ value: full, kept: 50, dropped: 0 });
    expect(fitHostResolverRules(rs, full.length)).toEqual({ value: full, kept: 50, dropped: 0 });
    const over = fitHostResolverRules(rs, full.length - 1);
    expect(over.dropped).toBe(1);
    expect(over.value.length).toBeLessThanOrEqual(full.length - 1);
    expect(over.value).toBe(full.slice(0, full.lastIndexOf(', MAP ')));
  });

  it('the max rule count fits on macOS but is trimmed on Windows and Linux, never over budget', () => {
    const rs = rules(MAX_LOCAL_DNS_RULES);
    for (const p of ['win32', 'linux', 'darwin'] as const) {
      const fit = fitHostResolverRules(rs, hostResolverRulesBudget(p));
      expect(fit.value.length, p).toBeLessThanOrEqual(hostResolverRulesBudget(p));
      expect(fit.kept + fit.dropped, p).toBe(rs.length);
    }
    expect(fitHostResolverRules(rs, hostResolverRulesBudget('darwin')).dropped).toBe(0);
    expect(fitHostResolverRules(rs, hostResolverRulesBudget('win32')).dropped).toBeGreaterThan(0);
  });

  it('kept rules are a prefix of the priority order (exact hosts survive before wildcards)', () => {
    const rs = parseLocalDnsRules('block *.a.test\nblock *.b.c.test\n10.0.0.1 exact.test').rules;
    const full = toHostResolverRules(rs);
    const one = fitHostResolverRules(rs, full.indexOf(', MAP '));
    expect(one).toMatchObject({ value: 'MAP exact.test 10.0.0.1', kept: 1, dropped: 2 });
    expect(fitHostResolverRules(rs, 0)).toEqual({ value: '', kept: 0, dropped: 3 });
  });
});
