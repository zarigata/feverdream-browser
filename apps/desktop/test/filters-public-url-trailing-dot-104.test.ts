import { describe, it, expect } from 'vitest';
import net from 'node:net';
import { isPublicHttpsUrl } from '../src/main/filters';
import { resolveDohUrl } from '../src/shared/doh';

// Oracle probe (variation 104): IPv4 edges ±1 matched net.BlockList, but a fully
// qualified trailing dot ("localhost.", "nas.local.") skipped the name checks.
describe('isPublicHttpsUrl', () => {
  it.each(['localhost.', 'localhost..', 'foo.localhost.', 'nas.local.', 'LOCALHOST.', 'nas.LOCAL.'])('blocks %s', (h) => {
    expect(isPublicHttpsUrl(`https://${h}/list.txt`)).toBe(false);
  });
  it.each(['example.com.', 'easylist.to', 'local.example', 'localhost.example.com'])('allows %s', (h) => {
    expect(isPublicHttpsUrl(`https://${h}/list.txt`)).toBe(true);
  });
  it.each(['localhost.', 'foo.localhost.', 'nas.local.'])('custom DoH endpoint on %s is refused', (h) => {
    expect(resolveDohUrl(`https://${h}/dns-query`)).toBeNull();
  });
  it('agrees with net.BlockList at every private IPv4 range edge ±1', () => {
    const bl = new net.BlockList();
    const ranges = [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16]] as const;
    for (const [a, p] of ranges) bl.addSubnet(a, p, 'ipv4');
    const toNum = (s: string) => s.split('.').reduce((a, b) => a * 256 + Number(b), 0);
    const toIp = (n: number) => [24, 16, 8, 0].map((s) => (n >>> s) & 255).join('.');
    for (const [a, p] of ranges) {
      const start = toNum(a), end = start + 2 ** (32 - p) - 1;
      for (const n of [start - 1, start, start + 1, end - 1, end, end + 1].filter((x) => x >= 0)) {
        expect(isPublicHttpsUrl(`https://${toIp(n)}/l.txt`), toIp(n)).toBe(!bl.check(toIp(n), 'ipv4'));
      }
    }
  });
});
