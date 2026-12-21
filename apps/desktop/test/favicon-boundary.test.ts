import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { FaviconCache } from '../src/main/favicon';

const MAX = 64 * 1024;

function stubFetch(bytes: number, contentType = 'image/x-icon'): typeof fetch {
  return (async () => ({
    ok: true,
    headers: { get: (name: string) => (name.toLowerCase() === 'content-type' ? contentType : null) },
    arrayBuffer: async () => new Uint8Array(bytes).buffer,
  })) as unknown as typeof fetch;
}

function fixture(fetchFn: typeof fetch): FaviconCache {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-fav-'));
  return new FaviconCache(new Db(path.join(dir, 'test.db')), fetchFn);
}

describe('FaviconCache size boundary', () => {
  it('accepts exactly MAX bytes, rejects MAX+1 and non-image types', async () => {
    expect(await fixture(stubFetch(MAX)).resolveFavicon('https://example.com/')).not.toBeNull();
    expect(await fixture(stubFetch(MAX + 1)).resolveFavicon('https://example.com/')).toBeNull();
    expect(await fixture(stubFetch(16, 'text/html')).resolveFavicon('https://example.com/')).toBeNull();
    expect(await fixture(stubFetch(0)).resolveFavicon('https://example.com/')).toBeNull();
  });

  it('negative-caches failures for the TTL (no refetch storm)', async () => {
    let calls = 0;
    const failing = (async () => {
      calls++;
      return { ok: false, headers: { get: () => null }, arrayBuffer: async () => new ArrayBuffer(0) };
    }) as unknown as typeof fetch;
    const cache = fixture(failing);
    expect(await cache.resolveFavicon('https://nope.example/')).toBeNull();
    expect(await cache.resolveFavicon('https://nope.example/other')).toBeNull();
    expect(calls).toBe(1);
  });

  it('dedupes concurrent resolves for the same domain', async () => {
    let calls = 0;
    const counting = stubFetch(8);
    const wrapped = (async (...args: Parameters<typeof fetch>) => {
      calls++;
      return counting(...args);
    }) as typeof fetch;
    const cache = fixture(wrapped);
    const [a, b] = await Promise.all([
      cache.resolveFavicon('https://example.com/'),
      cache.resolveFavicon('https://example.com/page'),
    ]);
    expect(a).toBe(b);
    expect(calls).toBe(1);
  });
});
