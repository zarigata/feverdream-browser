import { describe, expect, it } from 'vitest';
import { normalizeOrigin } from '../src/main/ipc';

describe('normalizeOrigin', () => {
  it.each([
    ['https://Example.com/path?q=1', 'https://example.com'],
    ['https://example.com:443/', 'https://example.com'],
    ['http://example.com:8080/', 'http://example.com:8080'],
    ['example.com', 'example.com'],
    ['example.com:3000', 'example.com:3000'],
    ['', ''],
    ['javascript:alert(1)', 'javascript:alert(1)'],
    ['data:text/html,x', 'data:text/html,x'],
    ['file:///etc/passwd', 'file:///etc/passwd'],
    ['not a url !!', 'not a url !!'],
  ])('normalizeOrigin(%j) → %j', (input, expected) => {
    expect(normalizeOrigin(input)).toBe(expected);
  });
});
