import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { FaviconCache } from '../src/main/favicon';

const dirs: string[] = [];
let db: Db | undefined;

function openDb(dir: string) {
  db = new Db(path.join(dir, 'test.db'));
  return db;
}

afterEach(() => {
  vi.useRealTimers();
  db?.close();
  db = undefined;
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

function mockFetch(status: number, contentType: string, body: Uint8Array) {
  return vi.fn(async () => ({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name: string) => (name.toLowerCase() === 'content-type' ? contentType : null) },
    arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength),
  }));
}

describe('favicon positive cache: persistence', () => {
  it('set/get survives restart; keys are normalized (case/whitespace)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-fav-'));
    dirs.push(dir);
    const cache = new FaviconCache(openDb(dir));
    cache.set('  Example.COM ', 'data:image/x-icon;base64,AAA');
    expect(cache.get('example.com')).toBe('data:image/x-icon;base64,AAA');
    db!.close();
    const restarted = new FaviconCache(openDb(dir));
    expect(restarted.get('EXAMPLE.com')).toBe('data:image/x-icon;base64,AAA');
    expect(restarted.get('')).toBeNull();
    expect(restarted.get('  ')).toBeNull();
  });

  it('set() overwrites (upsert) and empty key is a no-op', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-fav1-'));
    dirs.push(dir);
    const cache = new FaviconCache(openDb(dir));
    cache.set('a.example', 'data:1');
    cache.set('a.example', 'data:2');
    cache.set('', 'data:nope');
    expect(cache.get('a.example')).toBe('data:2');
  });
});

describe('favicon negative cache: in-memory only, TTL boundaries', () => {
  it('404 suppresses refetch within 5min; restart refetches', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-fav2-'));
    dirs.push(dir);
    const fetchFn = mockFetch(404, 'text/html', new Uint8Array([1]));
    const cache = new FaviconCache(openDb(dir), fetchFn as unknown as typeof fetch);
    await expect(cache.resolveFavicon('https://a.example/')).resolves.toBeNull();
    expect(fetchFn).toHaveBeenCalledTimes(1);
    // Still negative-cached: no second fetch.
    await expect(cache.resolveFavicon('https://a.example/')).resolves.toBeNull();
    expect(fetchFn).toHaveBeenCalledTimes(1);
    // Negative cache does not survive restart (in-memory only).
    db!.close();
    const restarted = new FaviconCache(openDb(dir), fetchFn as unknown as typeof fetch);
    await expect(restarted.resolveFavicon('https://a.example/')).resolves.toBeNull();
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('TTL boundary: suppressed at 5min-1ms, refetched at exactly 5min', async () => {
    vi.useFakeTimers();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-fav3-'));
    dirs.push(dir);
    const fetchFn = mockFetch(404, 'text/html', new Uint8Array([1]));
    const cache = new FaviconCache(openDb(dir), fetchFn as unknown as typeof fetch);
    await cache.resolveFavicon('https://a.example/');
    expect(fetchFn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000 - 1);
    await cache.resolveFavicon('https://a.example/');
    expect(fetchFn).toHaveBeenCalledTimes(1); // still suppressed
    await vi.advanceTimersByTimeAsync(1);
    await cache.resolveFavicon('https://a.example/');
    expect(fetchFn).toHaveBeenCalledTimes(2); // TTL expired at exactly 5min
  });

  it('successful fetch is cached in DB, so restart serves from disk without fetch', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-fav4-'));
    dirs.push(dir);
    const fetchFn = mockFetch(200, 'image/x-icon', new Uint8Array([1, 2, 3]));
    const cache = new FaviconCache(openDb(dir), fetchFn as unknown as typeof fetch);
    await expect(cache.resolveFavicon('https://a.example/page')).resolves.toBe(
      `data:image/x-icon;base64,${Buffer.from([1, 2, 3]).toString('base64')}`,
    );
    db!.close();
    const fetchFn2 = mockFetch(500, 'text/html', new Uint8Array([9]));
    const restarted = new FaviconCache(openDb(dir), fetchFn2 as unknown as typeof fetch);
    await expect(restarted.resolveFavicon('https://a.example/')).resolves.toBe(
      `data:image/x-icon;base64,${Buffer.from([1, 2, 3]).toString('base64')}`,
    );
    expect(fetchFn2).not.toHaveBeenCalled();
  });
});

describe('favicon fetch validation', () => {
  it('non-image content-type, empty body and oversize body are rejected and negative-cached', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-fav5-'));
    dirs.push(dir);
    const cases: Array<[string, number, string, Uint8Array]> = [
      ['html', 200, 'text/html', new Uint8Array([1, 2, 3])],
      ['empty', 200, 'image/png', new Uint8Array([])],
      ['oversize', 200, 'image/png', new Uint8Array(64 * 1024 + 1)],
    ];
    for (const [name, status, ct, body] of cases) {
      const fetchFn = mockFetch(status, ct, body);
      const cache = new FaviconCache(openDb(dir), fetchFn as unknown as typeof fetch);
      await expect(cache.resolveFavicon(`https://${name}.example/`)).resolves.toBeNull();
      expect(cache.get(`${name}.example`)).toBeNull();
    }
  });

  it('concurrent resolves for the same domain share one inflight fetch', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-fav6-'));
    dirs.push(dir);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const fetchFn = vi.fn(async () => {
      await gate;
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'image/png' },
        arrayBuffer: async () => new Uint8Array([7]).buffer,
      };
    });
    const cache = new FaviconCache(openDb(dir), fetchFn as unknown as typeof fetch);
    const p1 = cache.resolveFavicon('https://a.example/');
    const p2 = cache.resolveFavicon('https://a.example/other');
    release();
    await expect(p1).resolves.toBe(`data:image/png;base64,${Buffer.from([7]).toString('base64')}`);
    await expect(p2).resolves.toBe(`data:image/png;base64,${Buffer.from([7]).toString('base64')}`);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('malformed URLs never fetch; non-http(s) schemes fall back to https fetch', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-fav7-'));
    dirs.push(dir);
    const fetchFn = mockFetch(200, 'image/png', new Uint8Array([1]));
    const cache = new FaviconCache(openDb(dir), fetchFn as unknown as typeof fetch);
    await expect(cache.resolveFavicon('not a url')).resolves.toBeNull();
    await expect(cache.resolveFavicon('')).resolves.toBeNull();
    expect(fetchFn).not.toHaveBeenCalled();
    // originFor() returns '' for non-http(s), so the fetch falls back to
    // https://<domain>/favicon.ico by design.
    await expect(cache.resolveFavicon('ftp://b.example/')).resolves.toBe(
      `data:image/png;base64,${Buffer.from([1]).toString('base64')}`,
    );
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(fetchFn.mock.calls[0][0]).toBe('https://b.example/favicon.ico');
  });
});
