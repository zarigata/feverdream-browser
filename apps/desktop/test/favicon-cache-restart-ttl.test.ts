import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { FaviconCache } from '../src/main/favicon';

const T0 = 1_700_000_000_000;
const TTL = 5 * 60 * 1000;

const dirs: string[] = [];
const dbs: Db[] = [];

function openDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-fav-'));
  dirs.push(dir);
  const db = new Db(path.join(dir, 'test.db'));
  dbs.push(db);
  return db;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});

afterEach(() => {
  vi.useRealTimers();
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

function stubFetch(status: number, contentType: string, body: string) {
  const calls: string[] = [];
  const fn = (async (url: string) => {
    calls.push(url);
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: { get: (k: string) => (k.toLowerCase() === 'content-type' ? contentType : null) },
      arrayBuffer: async () => new TextEncoder().encode(body).buffer as ArrayBuffer,
    };
  }) as unknown as typeof fetch;
  return { fn, calls };
}

describe('FaviconCache restart and negative TTL', () => {
  it('set/get round-trips across a Db restart; keys are case/whitespace normalized', () => {
    const db = openDb();
    const cache = new FaviconCache(db);
    cache.set('  EXAMPLE.com ', 'data:image/x-icon;base64,AAAA');
    expect(cache.get('example.com')).toBe('data:image/x-icon;base64,AAAA');
    expect(cache.get('')).toBeNull();
    db.close();
    const db2 = new Db(path.join(dirs[0]!, 'test.db'));
    dbs.push(db2);
    expect(new FaviconCache(db2).get('EXAMPLE.COM')).toBe('data:image/x-icon;base64,AAAA');
  });

  it('successful fetch caches and returns data URL; second resolve uses the DB', async () => {
    const db = openDb();
    const { fn, calls } = stubFetch(200, 'image/x-icon', 'ICON');
    const cache = new FaviconCache(db, fn);
    const first = await cache.resolveFavicon('https://example.com/page');
    expect(first).toBe(`data:image/x-icon;base64,${Buffer.from('ICON').toString('base64')}`);
    expect(calls).toEqual(['https://example.com/favicon.ico']);
    const second = await cache.resolveFavicon('https://example.com/other');
    expect(second).toBe(first);
    expect(calls).toHaveLength(1);
  });

  it('404 records a negative entry: no refetch within TTL, refetch at TTL+1ms', async () => {
    const db = openDb();
    const { fn, calls } = stubFetch(404, 'text/html', 'nope');
    const cache = new FaviconCache(db, fn);
    expect(await cache.resolveFavicon('https://example.com/')).toBeNull();
    vi.advanceTimersByTime(TTL - 1);
    expect(await cache.resolveFavicon('https://example.com/')).toBeNull();
    expect(calls).toHaveLength(1);
    vi.advanceTimersByTime(2); // now TTL + 1 ms after the miss
    expect(await cache.resolveFavicon('https://example.com/')).toBeNull();
    expect(calls).toHaveLength(2);
  });

  it('negative TTL expires at exactly TTL (strict <)', async () => {
    const db = openDb();
    const { fn, calls } = stubFetch(404, 'text/html', 'nope');
    const cache = new FaviconCache(db, fn);
    expect(await cache.resolveFavicon('https://example.com/')).toBeNull();
    vi.advanceTimersByTime(TTL); // exactly TTL: condition is <, so refetch
    expect(await cache.resolveFavicon('https://example.com/')).toBeNull();
    expect(calls).toHaveLength(2);
  });

  it('exactly MAX bytes is cached; empty body and 299/300 statuses', async () => {
    const db = openDb();
    const max = stubFetch(200, 'image/png', 'x'.repeat(64 * 1024));
    const cache = new FaviconCache(db, max.fn);
    expect(await cache.resolveFavicon('https://max.example/')).toMatch(/^data:image\/png;base64,/);
    expect(cache.get('max.example')).not.toBeNull();

    const empty = stubFetch(200, 'image/x-icon', '');
    expect(await new FaviconCache(db, empty.fn).resolveFavicon('https://empty.example/')).toBeNull();

    const redirect = stubFetch(300, 'image/x-icon', 'ICON');
    expect(await new FaviconCache(db, redirect.fn).resolveFavicon('https://redir.example/')).toBeNull();
  });

  it('content-type with parameters uses the bare mime', async () => {
    const db = openDb();
    const { fn } = stubFetch(200, 'image/png; charset=utf-8', 'PNG!');
    const cache = new FaviconCache(db, fn);
    expect(await cache.resolveFavicon('https://mime.example/')).toBe(
      `data:image/png;base64,${Buffer.from('PNG!').toString('base64')}`,
    );
  });

  it('non-image and oversized bodies are misses, not cached', async () => {
    const db = openDb();
    const html = stubFetch(200, 'text/html', '<html/>');
    expect(await new FaviconCache(db, html.fn).resolveFavicon('https://a.example/')).toBeNull();
    expect(new FaviconCache(db).get('a.example')).toBeNull();

    const big = stubFetch(200, 'image/png', 'x'.repeat(64 * 1024 + 1));
    expect(await new FaviconCache(db, big.fn).resolveFavicon('https://b.example/')).toBeNull();
    expect(new FaviconCache(db).get('b.example')).toBeNull();
  });
});
