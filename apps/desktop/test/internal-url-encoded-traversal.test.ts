import { describe, expect, it } from 'vitest';
import { parseInternalUrl, isInternalUrl } from '../src/shared/url';

describe('encoded traversal through parseInternalUrl', () => {
  it('%2e%2e escapes /assets/ prefix and is not treated as an asset', () => {
    const p = parseInternalUrl('feverdream://internal/assets/%2e%2e/%2e%2e/etc/passwd?x=1');
    expect(p?.isAsset).toBe(false);
    expect(isInternalUrl('feverdream://internal/assets/%2e%2e/%2e%2e/etc/passwd')).toBe(false);
  });
  it('%2f-encoded separators stay literal inside assets (not a traversal)', () => {
    const p = parseInternalUrl('feverdream://internal/assets/..%2f..%2fsecret.txt');
    expect(p?.isAsset).toBe(true);
  });
  it('double-encoded %252e stays literal and is not an asset page escape', () => {
    const p = parseInternalUrl('feverdream://internal/assets/%252e%252e/secret.txt');
    expect(p?.isAsset).toBe(true);
  });
  it('plain traversal in path is not an asset', () => {
    const p = parseInternalUrl('feverdream://internal/assets/../../secret.txt');
    expect(p?.isAsset).toBe(false);
  });
});
