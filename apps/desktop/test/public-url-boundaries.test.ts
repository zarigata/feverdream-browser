import { describe, expect, it } from 'vitest';
import { isPublicHttpsUrl } from '../src/main/filters';

describe('isPublicHttpsUrl boundaries', () => {
  it('accepts public hosts, rejects private ranges at their edges', () => {
    expect(isPublicHttpsUrl('https://example.com/list.txt')).toBe(true);
    expect(isPublicHttpsUrl('https://172.15.0.1/x')).toBe(true); // just below 172.16/12
    expect(isPublicHttpsUrl('https://172.16.0.1/x')).toBe(false);
    expect(isPublicHttpsUrl('https://172.31.255.255/x')).toBe(false);
    expect(isPublicHttpsUrl('https://172.32.0.1/x')).toBe(true); // just above 172.16/12
    expect(isPublicHttpsUrl('https://100.63.0.1/x')).toBe(true); // below CGNAT 100.64/10
    expect(isPublicHttpsUrl('https://100.64.0.1/x')).toBe(false);
    expect(isPublicHttpsUrl('https://100.127.255.255/x')).toBe(false);
    expect(isPublicHttpsUrl('https://100.128.0.1/x')).toBe(true); // above CGNAT
    expect(isPublicHttpsUrl('https://169.253.0.1/x')).toBe(true);
    expect(isPublicHttpsUrl('https://169.254.169.254/latest/meta-data')).toBe(false);
    expect(isPublicHttpsUrl('http://example.com/x')).toBe(false); // http not allowed
    expect(isPublicHttpsUrl('https://localhost/x')).toBe(false);
    expect(isPublicHttpsUrl('https://[::1]/x')).toBe(false);
    expect(isPublicHttpsUrl('not a url')).toBe(false);
  });
});
