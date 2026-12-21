import { describe, expect, it } from 'vitest';
import { parseInternalUrl } from '../src/shared/url';
import { isBlockedNav } from '../src/main/url-policy';

describe('internal URL traversal classification', () => {
  it.each([
    'feverdream://assets/../secret',
    'feverdream://assets/%2e%2e/secret',
    'feverdream://assets/..%2fsecret',
    'feverdream://assets/../../etc/passwd',
  ])('%s collapses to a page (never an asset), so the file jail is never reached', (url) => {
    const parsed = parseInternalUrl(url);
    expect(parsed?.isAsset).toBe(false);
    expect(parsed?.page).toBe('assets');
  });
  it('legitimate asset paths stay assets (navigation-blocked); pages stay pages', () => {
    expect(parseInternalUrl('feverdream://internal/assets/js/index-abc123.js')?.isAsset).toBe(true);
    expect(isBlockedNav('feverdream://internal/assets/js/index-abc123.js')).toBe(true);
    expect(parseInternalUrl('feverdream://settings')?.page).toBe('settings');
    expect(isBlockedNav('feverdream://settings')).toBe(false);
  });
});
