import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { FaviconCache } from '../src/main/favicon';

let db: Db;
beforeEach(() => {
  db = new Db(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-fav-')), 't.db'));
  db.run('CREATE TABLE IF NOT EXISTS favicons (domain TEXT PRIMARY KEY, data_url TEXT NOT NULL, updated_at INTEGER NOT NULL)');
});
afterEach(() => db.close());

const img = (bytes: number, type = 'image/png') =>
  new Response(new Uint8Array(bytes).fill(1), { status: 200, headers: { 'Content-Type': type } });

describe('FaviconCache boundaries', () => {
  it('size: 65535 and 65536 accepted, 65537 rejected; 0 rejected', async () => {
    const ok = new FaviconCache(db, async () => img(65536));
    expect(await ok.resolveFavicon('https://a.example/')).not.toBeNull();
    const over = new FaviconCache(db, async () => img(65537));
    expect(await over.resolveFavicon('https://b.example/')).toBeNull();
    const zero = new FaviconCache(db, async () => img(0));
    expect(await zero.resolveFavicon('https://c.example/')).toBeNull();
    expect(db.get('SELECT COUNT(*) AS n FROM favicons')).toEqual({ n: 1 });
  });

  it('content-type must start with image/ (case-insensitive, params stripped)', async () => {
    const html = new FaviconCache(db, async () => img(10, 'text/html'));
    expect(await html.resolveFavicon('https://d.example/')).toBeNull();
    const upper = new FaviconCache(db, async () => img(10, 'IMAGE/PNG; charset=binary'));
    const got = await upper.resolveFavicon('https://e.example/');
    expect(got).toMatch(/^data:image\/png;base64,/);
  });

  it('in-flight dedupe: concurrent resolves share one fetch', async () => {
    let calls = 0;
    const cache = new FaviconCache(db, async () => { calls++; await new Promise((r) => setTimeout(r, 20)); return img(10); });
    const [a, b] = await Promise.all([cache.resolveFavicon('https://f.example/'), cache.resolveFavicon('https://f.example/')]);
    expect(a).toBe(b);
    expect(calls).toBe(1);
  });

  it('negative TTL: miss suppresses refetch for 5 min, then refetches', async () => {
    vi.useFakeTimers();
    let calls = 0;
    const cache = new FaviconCache(db, async () => { calls++; return new Response('nope', { status: 404 }); });
    await cache.resolveFavicon('https://g.example/');
    await cache.resolveFavicon('https://g.example/');
    expect(calls).toBe(1);
    vi.advanceTimersByTime(5 * 60 * 1000 - 1);
    await cache.resolveFavicon('https://g.example/');
    expect(calls).toBe(1);
    vi.advanceTimersByTime(1);
    await cache.resolveFavicon('https://g.example/');
    expect(calls).toBe(2);
    vi.useRealTimers();
  });

  it('get/set normalize case and trim; non-http origins fall back to https://domain', async () => {
    const cache = new FaviconCache(db, async () => img(10));
    cache.set('  Example.COM  ', 'data:image/x-icon;base64,AA==');
    expect(cache.get('example.com')).toBe('data:image/x-icon;base64,AA==');
    // domainFor is scheme-agnostic; ftp: falls back to https://domain fetch.
    expect(await cache.resolveFavicon('ftp://h.example/')).not.toBeNull();
    const seen: string[] = [];
    const cache2 = new FaviconCache(db, async (url) => { seen.push(url); return img(10); });
    await cache2.resolveFavicon('ftp://i.example/path');
    expect(seen[0]).toBe('https://i.example/favicon.ico');
  });
});
