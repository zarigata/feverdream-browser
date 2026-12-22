import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { FaviconCache } from '../src/main/favicon';

const dirs: string[] = [];
const dbs: Db[] = [];

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(1_700_000_000_000); });
afterEach(() => {
  vi.useRealTimers();
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

function openCache(fetchFn: typeof fetch) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-fav-'));
  dirs.push(dir);
  const db = new Db(path.join(dir, 'test.db'));
  dbs.push(db);
  return new FaviconCache(db, fetchFn);
}

function fakeResponse(status: number, contentType: string, bytes: number) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name: string) => (name.toLowerCase() === 'content-type' ? contentType : null) },
    arrayBuffer: async () => new Uint8Array(bytes).buffer,
  } as unknown as Response;
}

describe('FaviconCache size boundary (0 / 1 / 64KiB / 64KiB+1)', () => {
  it('0-byte body is rejected and not cached', async () => {
    const fetchFn = vi.fn().mockResolvedValue(fakeResponse(200, 'image/x-icon', 0));
    const cache = openCache(fetchFn);
    await expect(cache.resolveFavicon('https://empty.example/')).resolves.toBeNull();
    expect(cache.get('empty.example')).toBeNull();
  });

  it('1-byte body is accepted', async () => {
    const fetchFn = vi.fn().mockResolvedValue(fakeResponse(200, 'image/x-icon', 1));
    const cache = openCache(fetchFn);
    await expect(cache.resolveFavicon('https://tiny.example/')).resolves.toBe('data:image/x-icon;base64,AA==');
    expect(cache.get('tiny.example')).toBe('data:image/x-icon;base64,AA==');
  });

  it('exactly 64 KiB (65536) is accepted', async () => {
    const fetchFn = vi.fn().mockResolvedValue(fakeResponse(200, 'image/png', 65536));
    const cache = openCache(fetchFn);
    const got = await cache.resolveFavicon('https://max.example/');
    expect(got).not.toBeNull();
    expect(got!.startsWith('data:image/png;base64,')).toBe(true);
    expect(cache.get('max.example')).toBe(got);
  });

  it('65537 bytes (one over) is rejected and not cached', async () => {
    const fetchFn = vi.fn().mockResolvedValue(fakeResponse(200, 'image/png', 65537));
    const cache = openCache(fetchFn);
    await expect(cache.resolveFavicon('https://over.example/')).resolves.toBeNull();
    expect(cache.get('over.example')).toBeNull();
  });

  it('non-image content-type and non-OK status are rejected', async () => {
    const fetchFn = vi.fn()
      .mockResolvedValueOnce(fakeResponse(200, 'text/html', 8))
      .mockResolvedValueOnce(fakeResponse(404, 'image/x-icon', 8));
    const cache = openCache(fetchFn);
    await expect(cache.resolveFavicon('https://html.example/')).resolves.toBeNull();
    await expect(cache.resolveFavicon('https://missing.example/')).resolves.toBeNull();
    expect(cache.get('html.example')).toBeNull();
    expect(cache.get('missing.example')).toBeNull();
  });

  it('concurrent resolves for one domain share a single fetch', async () => {
    let release!: (r: Response) => void;
    const gate = new Promise<Response>((resolve) => { release = resolve; });
    const fetchFn = vi.fn(() => gate);
    const cache = openCache(fetchFn);
    const p1 = cache.resolveFavicon('https://dup.example/');
    const p2 = cache.resolveFavicon('https://dup.example/page');
    release(fakeResponse(200, 'image/x-icon', 1) as Response);
    await expect(p1).resolves.toBe('data:image/x-icon;base64,AA==');
    await expect(p2).resolves.toBe('data:image/x-icon;base64,AA==');
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('negative cache suppresses refetch for 5 minutes, then allows one at exactly TTL', async () => {
    const fetchFn = vi.fn().mockResolvedValue(fakeResponse(404, 'image/x-icon', 4));
    const cache = openCache(fetchFn);
    await cache.resolveFavicon('https://gone.example/');
    expect(fetchFn).toHaveBeenCalledTimes(1);
    // 4:59.999 later — still suppressed.
    vi.setSystemTime(1_700_000_000_000 + 5 * 60 * 1000 - 1);
    await cache.resolveFavicon('https://gone.example/');
    expect(fetchFn).toHaveBeenCalledTimes(1);
    // Exactly 5:00.000 later — TTL expired (strict <), refetch allowed.
    vi.setSystemTime(1_700_000_000_000 + 5 * 60 * 1000);
    await cache.resolveFavicon('https://gone.example/');
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('malformed URLs and blank domains return null without fetching', async () => {
    const fetchFn = vi.fn();
    const cache = openCache(fetchFn);
    await expect(cache.resolveFavicon('not a url')).resolves.toBeNull();
    await expect(cache.resolveFavicon('')).resolves.toBeNull();
    expect(fetchFn).not.toHaveBeenCalled();
    expect(cache.get('')).toBeNull();
  });
});
