import { describe, it, expect } from 'vitest';
import { resolveAddress } from '../src/shared/url';

// Oracle: same rule as bare IPv4/localhost (ports 1..65535 navigate over http, 0 and >65535 are
// search text), with the WHATWG parser as the validity check for the literal itself.
// The Rust port (crates/core/src/resolve.rs) carries the identical table.
export const IPV6_TABLE: [string, string | null][] = [
  ['[::1]', 'http://[::1]'],
  ['[::1]:0', null],
  ['[::1]:1', 'http://[::1]:1'],
  ['[::1]:3000/x?y#z', 'http://[::1]:3000/x?y#z'],
  ['[::1]:65535', 'http://[::1]:65535'],
  ['[::1]:65536', null],
  ['[::1]:', null],
  ['[::1]:3000 x', null],
  ['[fe80::1%25en0]:80', null],
  ['[]:80', null],
  ['[gg::1]:80', null],
  ['[::1]:3a', null],
  ['[2001:db8::1]/path', 'http://[2001:db8::1]/path'],
];

describe('bare IPv6 literal in the omnibox: port 0 / 1 / 65535 / 65536 (variation 83)', () => {
  for (const [input, want] of IPV6_TABLE) {
    it(JSON.stringify(input), () => {
      const r = resolveAddress(input);
      if (want === null) expect(r.isSearch).toBe(true);
      else expect(r).toEqual({ url: want, isSearch: false });
      if (want) expect(() => new URL(want)).not.toThrow();
    });
  }
});
