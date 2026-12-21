import { describe, expect, it } from 'vitest';
import { resolveAddress } from '../src/shared/url';

describe('resolveAddress boundaries', () => {
  it('routes direct URLs vs searches at the right thresholds', () => {
    const isUrl = (input: string) => !resolveAddress(input).isSearch;
    expect(isUrl('https://example.com/')).toBe(true);
    expect(isUrl('example.com')).toBe(true);
    expect(isUrl('example.com/path?q=1')).toBe(true);
    expect(isUrl('localhost:3000')).toBe(true);
    expect(isUrl('127.0.0.1:8080')).toBe(true);
    expect(isUrl('example')).toBe(false);
    expect(isUrl('hello world')).toBe(false);
    expect(isUrl('999.999.999.999')).toBe(false); // invalid IPv4 octets
    expect(isUrl('256.1.1.1')).toBe(false);
    expect(isUrl('255.255.255.255')).toBe(true);
    expect(isUrl('example.com:0')).toBe(false); // port 0
    expect(isUrl('example.com:65535')).toBe(true);
    expect(isUrl('example.com:65536')).toBe(false); // port above max
    expect(isUrl('feverdream://settings')).toBe(true);
    expect(isUrl('feverdream://x:99999/')).toBe(false); // invalid internal port
    expect(resolveAddress('').url).toBe('feverdream://newtab');
  });
});
