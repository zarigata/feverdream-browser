import { describe, it, expect } from 'vitest';
import { parseLocalDnsRules, toHostResolverRules } from '../src/shared/local-dns';

const rng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

describe('local DNS: equivalent texts compile identically (seeded)', () => {
  for (const seed of [2, 64, 1024, 65536]) {
    it(`seed ${seed}: grouped vs one-per-line with noise`, () => {
      const r = rng(seed);
      const pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)];
      const int = (n: number) => Math.floor(r() * n);
      for (let round = 0; round < 300; round++) {
        // Unique hosts, grouped by target.
        const hosts = new Set<string>();
        while (hosts.size < 1 + int(12)) hosts.add(`${r() < 0.3 ? '*.' : ''}${pick(['a', 'b', 'cdn', 'x-y', 'n_1'])}${int(50)}.${pick(['test', 'example.com', 'lan'])}`);
        const groups = new Map<string, string[]>();
        for (const h of hosts) {
          const t = pick(['block', '10.0.0.1', '192.168.1.20', '::1', 'fe80::1', '0.0.0.0', '::', 'bare']);
          groups.set(t, [...(groups.get(t) ?? []), h]);
        }
        const lineFor = (t: string, hs: string[]) => (t === 'bare' ? hs.join(' ') : `${t} ${hs.join(' ')}`);
        // A: one line per target group, canonical whitespace.
        const a = [...groups].map(([t, hs]) => (t === 'bare' ? hs.map((h) => h).join('\n') : lineFor(t, hs))).join('\n');
        // B: same rules, one host per line, same relative host order, with blank lines, comments, tabs, CRLF, case.
        const bLines: string[] = [];
        for (const [t, hs] of groups) {
          for (const h of hs) {
            if (r() < 0.2) bLines.push(pick(['', '   ', '# comment', '! adblock-style comment', '\t']));
            const host = r() < 0.3 ? h.toUpperCase() : h;
            const sep = pick([' ', '\t', '  ', ' \t ']);
            const line = t === 'bare' ? host : `${t}${sep}${host}`;
            bLines.push(`${r() < 0.3 ? '  ' : ''}${line}${r() < 0.3 ? '  # trailing note' : ''}${r() < 0.3 ? '   ' : ''}`);
          }
        }
        const b = bLines.join(r() < 0.5 ? '\r\n' : '\n');
        const pa = parseLocalDnsRules(a);
        const pb = parseLocalDnsRules(b);
        const ctx = `seed=${seed} round=${round}\n--A--\n${a}\n--B--\n${b}`;
        expect(pa.errors, ctx).toEqual([]);
        expect(pb.errors, ctx).toEqual([]);
        expect(toHostResolverRules(pb.rules), ctx).toBe(toHostResolverRules(pa.rules));
      }
    });
  }
});
