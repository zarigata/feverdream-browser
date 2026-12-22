import { describe, it, expect } from 'vitest';
import { parseLocalDnsRules, toHostResolverRules } from '../src/shared/local-dns';

// Headless probe (variation 102): only '0.0.0.0', '::' and the full 8-group form blocked;
// other spellings of the unspecified address compiled to `MAP host [::0]`, which connects
// to the local machine instead of failing the lookup.
const compile = (addr: string) => toHostResolverRules(parseLocalDnsRules(`${addr} x.example`).rules);

describe('local DNS: every spelling of the unspecified address blocks', () => {
  it.each(['0.0.0.0', '::', '::0', '0::', '0::0', '0:0::0', '0000::', '::0.0.0.0', '::ffff:0.0.0.0', '0:0:0:0:0:0:0:0', '0:0:0:0:0:0:0.0.0.0', '0:0:0:0:0:FFFF:0.0.0.0'])('%s', (addr) => {
    expect(compile(addr)).toBe('MAP x.example ^NOTFOUND');
  });
  it.each(['::1', '0.0.0.1', '::0.0.0.1', '::ffff:0.0.0.1', '::ffff', '1::', 'fe80::1'])('%s still maps', (addr) => {
    expect(compile(addr)).toMatch(/^MAP x\.example [^^]/);
  });
});
