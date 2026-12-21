import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { FaviconCache } from '../src/main/favicon';

const TTL = 5 * 60 * 1000;

describe('FaviconCache negative-cache TTL boundary', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  it('no refetch at TTL-1ms; refetch at TTL+1ms', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-favttl-'));
    const db = new Db(path.join(dir, 't.db'));
    let calls = 0;
    const fetchFn = vi.fn(async () => {
      calls++;
      return new Response('nope', { status: 404 });
    });
    const cache = new FaviconCache(db, fetchFn as never);
    vi.setSystemTime(1_000_000);
    expect(await cache.resolveFavicon('https://a.example/page')).toBeNull();
    expect(calls).toBe(1);
    vi.setSystemTime(1_000_000 + TTL - 1);
    expect(await cache.resolveFavicon('https://a.example/page')).toBeNull();
    expect(calls).toBe(1);
    vi.setSystemTime(1_000_000 + TTL + 1);
    expect(await cache.resolveFavicon('https://a.example/page')).toBeNull();
    expect(calls).toBe(2);
    db.close();
  });
  it('concurrent resolves share one in-flight fetch', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-favttl2-'));
    const db = new Db(path.join(dir, 't.db'));
    let calls = 0;
    const fetchFn = vi.fn(async () => {
      calls++;
      return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-type': 'image/x-icon' } });
    });
    const cache = new FaviconCache(db, fetchFn as never);
    const results = await Promise.all([
      cache.resolveFavicon('https://a.example/'),
      cache.resolveFavicon('https://a.example/other'),
    ]);
    expect(calls).toBe(1);
    expect(results[0]).toContain('data:image/x-icon;base64,');
    db.close();
  });
});
