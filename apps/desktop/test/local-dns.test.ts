import { describe, it, expect } from 'vitest';
import {
  parseLocalDnsRules, toHostResolverRules, isValidRuleHost, isIpv4, isIpv6,
  MAX_LOCAL_DNS_RULES, NOT_FOUND,
} from '../src/shared/local-dns';

describe('local DNS rules', () => {
  it('parses hosts-file lines, block forms and comments', () => {
    const { rules, errors } = parseLocalDnsRules([
      '# comment',
      '0.0.0.0 ads.example.com tracker.example # trailing',
      ':: v6block.example',
      'block *.doubleclick.net',
      'bare.example',
      '192.168.1.10 NAS.home.',
      '::1 dev.test',
      '! adblock-style comment',
      '',
    ].join('\n'));
    expect(errors).toEqual([]);
    expect(rules).toEqual([
      { host: 'ads.example.com', target: null },
      { host: 'tracker.example', target: null },
      { host: 'v6block.example', target: null },
      { host: '*.doubleclick.net', target: null },
      { host: 'bare.example', target: null },
      { host: 'nas.home', target: '192.168.1.10' },
      { host: 'dev.test', target: '::1' },
    ]);
  });

  it('reports bad lines without dropping good ones', () => {
    const { rules, errors } = parseLocalDnsRules('999.1.1.1 a.example\nnot-an-ip b.example\n1.2.3.4 bad_host!x\n1.2.3.4\nblock\n1.2.3.4 ok.example\n5.6.7.8 ok.example');
    expect(rules).toEqual([{ host: 'ok.example', target: '1.2.3.4' }]);
    expect(errors.map((e) => e.line)).toEqual([1, 2, 3, 4, 5, 7]);
    expect(errors[2].reason).toContain('bad_host!x');
    expect(errors[5].reason).toContain('duplicate');
  });

  it('rule-injection characters never reach the switch', () => {
    for (const evil of ['a.example,MAP', 'a.example, MAP * 1.2.3.4', '*', '*.', 'a b', 'a..b', '-a.example', 'a-.example']) {
      expect(isValidRuleHost(evil.toLowerCase())).toBe(false);
    }
    const { rules } = parseLocalDnsRules('1.2.3.4 a.example,MAP\nblock *');
    expect(rules).toEqual([]);
  });

  it('label 63/64 and host 253/254 boundaries', () => {
    expect(isValidRuleHost(`${'a'.repeat(63)}.example`)).toBe(true);
    expect(isValidRuleHost(`${'a'.repeat(64)}.example`)).toBe(false);
    const host253 = [...Array(4)].map(() => 'a'.repeat(62)).join('.') + '.abcd'; // 4*62 + 3 dots + 5 = 256
    expect(host253.length).toBe(256);
    const exact253 = `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(61)}`;
    expect(exact253.length).toBe(253);
    expect(isValidRuleHost(exact253)).toBe(true);
    expect(isValidRuleHost(`${exact253}e`)).toBe(false);
  });

  it('IPv4 octet 254/255/256 and leading zeros; IPv6 forms', () => {
    expect(isIpv4('255.255.255.254')).toBe(true);
    expect(isIpv4('255.255.255.255')).toBe(true);
    expect(isIpv4('255.255.255.256')).toBe(false);
    expect(isIpv4('01.2.3.4')).toBe(false);
    expect(isIpv4('1.2.3')).toBe(false);
    for (const ok of ['::', '::1', 'fe80::1', '2001:db8::8a2e:370:7334', '1:2:3:4:5:6:7:8', '::ffff:1.2.3.4']) expect(isIpv6(ok), ok).toBe(true);
    for (const bad of ['1:2:3:4:5:6:7:8:9', '1::2::3', '12345::1', ':::', '1:2:3:4:5:6:7', 'g::1', '::ffff:1.2.3.256']) expect(isIpv6(bad), bad).toBe(false);
  });

  it('rule cap: limit-1 and limit accepted, limit+1 reported', () => {
    const lines = (n: number) => Array.from({ length: n }, (_, i) => `block h${i}.example`).join('\n');
    expect(parseLocalDnsRules(lines(MAX_LOCAL_DNS_RULES - 1)).rules).toHaveLength(MAX_LOCAL_DNS_RULES - 1);
    const at = parseLocalDnsRules(lines(MAX_LOCAL_DNS_RULES));
    expect(at.rules).toHaveLength(MAX_LOCAL_DNS_RULES);
    expect(at.errors).toEqual([]);
    const over = parseLocalDnsRules(lines(MAX_LOCAL_DNS_RULES + 1));
    expect(over.rules).toHaveLength(MAX_LOCAL_DNS_RULES);
    expect(over.errors).toHaveLength(1);
  });

  it('compiles exact hosts before wildcards, deeper wildcards first', () => {
    const { rules } = parseLocalDnsRules('block *.example.com\n10.0.0.1 a.example.com\nblock *.b.example.com\n::1 v6.test');
    expect(toHostResolverRules(rules)).toBe(
      `MAP a.example.com 10.0.0.1, MAP v6.test [::1], MAP *.b.example.com ${NOT_FOUND}, MAP *.example.com ${NOT_FOUND}`,
    );
    expect(toHostResolverRules([])).toBe('');
  });

  it('non-string / empty input is inert', () => {
    expect(parseLocalDnsRules(undefined)).toEqual({ rules: [], errors: [] });
    expect(parseLocalDnsRules(42)).toEqual({ rules: [], errors: [] });
    expect(parseLocalDnsRules('   \n\n#only\n')).toEqual({ rules: [], errors: [] });
  });
});
