import { describe, expect, it } from 'vitest';
import { normalizeNavUrl } from '../src/shared/url';

describe('normalizeNavUrl feverdream: boundaries', () => {
  it.each([
    ['', 'feverdream://newtab'],
    ['feverdream:', 'feverdream://newtab'],
    ['feverdream://', 'feverdream://newtab'],
    ['feverdream://?x=1', 'feverdream://newtab?x=1'],
    ['feverdream://#frag', 'feverdream://newtab#frag'],
    ['FEVERDREAM://SETTINGS', 'feverdream://settings'],
    ['feverdream:settings#shields', 'feverdream://settings#shields'],
    ['feverdream://history?days=7', 'feverdream://history?days=7'],
  ])('normalizeNavUrl(%j) → %j', (input, expected) => {
    expect(normalizeNavUrl(input)).toBe(expected);
  });
  it('external URLs delegate to resolveAddress', () => {
    expect(normalizeNavUrl('example.com')).toBe('https://example.com');
    expect(normalizeNavUrl('javascript:alert(1)')).not.toMatch(/^javascript:/i);
  });
});
