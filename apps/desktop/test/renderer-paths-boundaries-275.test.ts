import { describe, it, expect, vi } from 'vitest';

vi.mock('electron', () => ({ protocol: { registerSchemesAsPrivileged: vi.fn(), handle: vi.fn() }, net: { fetch: vi.fn() } }));

import { createRendererPaths } from '../src/main/protocol';

describe('createRendererPaths 275', () => {
  it('prod mode: feverdream://internal URLs with encoded windowId', () => {
    const p = createRendererPaths('/renderer', null);
    expect(p.chromeUrl('w 1')).toBe('feverdream://internal/index.html?chrome=1&windowId=w%201');
    expect(p.railUrl('w2')).toBe('feverdream://internal/index.html?rail=1&windowId=w2');
    expect(p.internalUrl('feverdream://settings', 'w1')).toBe('feverdream://internal/index.internal.html?url=feverdream%3A%2F%2Fsettings&windowId=w1');
  });

  it('dev mode: trailing slash stripped, windowId encoding, empty windowId omits param', () => {
    const p = createRendererPaths('/renderer', 'http://localhost:5173/');
    expect(p.chromeUrl('w1')).toBe('http://localhost:5173/index.html?chrome=1&windowId=w1');
    expect(p.devServerUrl).toBe('http://localhost:5173');
    expect(p.internalUrl('feverdream://x', '')).toBe('http://localhost:5173/index.internal.html?url=feverdream%3A%2F%2Fx');
  });

  it('dev mode: null vs empty devServerUrl are both prod', () => {
    expect(createRendererPaths('/r', null).chromeUrl('w')).toContain('feverdream://');
    expect(createRendererPaths('/r', '').chromeUrl('w')).toContain('feverdream://');
  });
});
