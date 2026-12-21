import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { createRendererPaths } from '../src/main/protocol';
import { parseInternalUrl, isInternalUrl } from '../src/shared/url';

describe('feverdream:// URL construction seam', () => {
  it('prod paths use feverdream://internal with windowId encoded', () => {
    const paths = createRendererPaths('/renderer', null);
    expect(paths.chromeUrl('w 1')).toBe('feverdream://internal/index.html?chrome=1&windowId=w%201');
    expect(paths.railUrl('w1')).toBe('feverdream://internal/index.html?rail=1&windowId=w1');
    expect(paths.internalUrl('feverdream://settings', 'w1'))
      .toBe('feverdream://internal/index.internal.html?url=feverdream%3A%2F%2Fsettings&windowId=w1');
  });
  it('dev paths point at the Vite server with trailing slash stripped', () => {
    const paths = createRendererPaths('/renderer', 'http://localhost:5173/');
    expect(paths.chromeUrl('w1')).toBe('http://localhost:5173/index.html?chrome=1&windowId=w1');
    expect(paths.internalUrl('feverdream://settings', '')).toBe('http://localhost:5173/index.internal.html?url=feverdream%3A%2F%2Fsettings');
  });
  it('built internal URLs round-trip through parseInternalUrl + isInternalUrl', () => {
    const paths = createRendererPaths('/renderer', null);
    const url = paths.internalUrl('feverdream://settings', 'w1');
    const parsed = parseInternalUrl(url);
    expect(parsed?.isAsset).toBe(false);
    expect(isInternalUrl(url)).toBe(true);
  });
  it('lexical jail: normalized asset candidate inside rendererDir only', () => {
    const base = path.normalize('/renderer');
    const ok = path.normalize(path.join(base, 'assets/icon.svg'));
    expect(ok.startsWith(base + path.sep)).toBe(true);
    const escape = path.normalize(path.join(base, 'assets/../../etc/passwd'));
    expect(escape.startsWith(base + path.sep)).toBe(false);
  });
});
