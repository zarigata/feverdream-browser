import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { FaviconCache } from '../src/main/favicon';

function makeCache(fetchFn: typeof fetch) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-fav-'));
  const db = new Db(path.join(dir, 'test.db'));
  return { db, cache: new FaviconCache(db, fetchFn) };
}

describe('FaviconCache sequences', () => {
  it('concurrent resolves for one domain fetch once', async () => {
    let calls = 0;
    const fetchFn = (async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 5));
      return { ok: true, headers: { get: () => 'image/x-icon' }, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer } as unknown as Response;
    }) as typeof fetch;
    const { cache } = makeCache(fetchFn);
    const [a, b] = await Promise.all([cache.resolveFavicon('https://x.example/'), cache.resolveFavicon('https://x.example/other')]);
    expect(calls).toBe(1);
    expect(a).toBe(b);
    expect(a).toContain('data:image/x-icon;base64,');
  });
  it('404 sets negative cache: second resolve does not refetch', async () => {
    let calls = 0;
    const fetchFn = (async () => { calls++; return { ok: false, headers: { get: () => null }, arrayBuffer: async () => new ArrayBuffer(0) } as unknown as Response; }) as typeof fetch;
    const { cache } = makeCache(fetchFn);
    expect(await cache.resolveFavicon('https://miss.example/')).toBeNull();
    expect(await cache.resolveFavicon('https://miss.example/')).toBeNull();
    expect(calls).toBe(1);
  });
  it('corrupt row (empty data_url) falls through to fetch, then overwrites', async () => {
    const fetchFn = (async () => ({ ok: true, headers: { get: () => 'image/png' }, arrayBuffer: async () => new Uint8Array([9]).buffer }) as unknown as Response) as typeof fetch;
    const { db, cache } = makeCache(fetchFn);
    db.run("INSERT INTO favicons (domain, data_url, updated_at) VALUES ('corrupt.example', '', 0)");
    const result = await cache.resolveFavicon('https://corrupt.example/');
    expect(result).toContain('data:image/png;base64,');
    expect(cache.get('CORRUPT.EXAMPLE')).toContain('data:image/png;base64,');
  });
  it('oversized icon (>64KB) is rejected and negatively cached', async () => {
    let calls = 0;
    const fetchFn = (async () => { calls++; return { ok: true, headers: { get: () => 'image/png' }, arrayBuffer: async () => new Uint8Array(70 * 1024).buffer } as unknown as Response; }) as typeof fetch;
    const { cache } = makeCache(fetchFn);
    expect(await cache.resolveFavicon('https://big.example/')).toBeNull();
    expect(await cache.resolveFavicon('https://big.example/')).toBeNull();
    expect(calls).toBe(1);
  });
});
