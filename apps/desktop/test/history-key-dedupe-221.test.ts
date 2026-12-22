import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { HistoryRepo, historyKey } from '../src/main/history';

let db: Db;
const mk = () => new HistoryRepo({ db } as any);
const seed = (v: number, seedN = 221) => { let s = seedN; return () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s % v; }; };

beforeEach(() => {
  db = new Db(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-hist-')), 't.db'));
  db.run('CREATE TABLE IF NOT EXISTS history (id TEXT PRIMARY KEY, url TEXT NOT NULL, title TEXT, favicon TEXT, visited_at INTEGER NOT NULL, visit_count INTEGER NOT NULL, transition TEXT)');
});
afterEach(() => db.close());

describe('HistoryRepo dedupe', () => {
  it('historyKey: scheme/host case + default port canonicalized; path preserved', () => {
    expect(historyKey('HTTPS://Example.COM:443/Path?Q=1#H')).toBe('https://example.com/Path?Q=1#H');
    expect(historyKey('http://example.com:80/')).toBe('http://example.com/');
    expect(historyKey('http://example.com:8080/')).toBe('http://example.com:8080/');
    expect(historyKey('feverdream://newtab')).toBeNull();
    expect(historyKey('not a url')).toBeNull();
  });

  it('equivalent URL variants dedupe to one row; visitCount increments', () => {
    const repo = mk();
    repo.add({ url: 'https://example.com/a', title: 'A' });
    repo.add({ url: 'HTTPS://EXAMPLE.COM:443/a', title: 'A2' });
    repo.add({ url: 'https://example.com/a', title: '' });
    const all = repo.all();
    expect(all).toHaveLength(1);
    expect(all[0].visitCount).toBe(3);
    expect(all[0].title).toBe('A2');
    expect(all[0].url).toBe('https://example.com/a');
  });

  it('legacy raw row (uppercase) is found and deduped, not duplicated', () => {
    db.run("INSERT INTO history (id, url, title, favicon, visited_at, visit_count, transition) VALUES ('legacy', 'HTTPS://LEGACY.EXAMPLE:443/x', 'Old', NULL, ?, 5, 'link')", Date.now());
    // Fallback matches the raw input verbatim; canonical key alone misses legacy rows.
    mk().add({ url: 'HTTPS://LEGACY.EXAMPLE:443/x', title: 'New' });
    expect(mk().all()).toHaveLength(1);
    expect(mk().all()[0].visitCount).toBe(6);
  });

  it('dedupe window: inside 1h collapses; past 1h inserts new row', () => {
    vi.useFakeTimers();
    const repo = mk();
    const t0 = new Date('2026-12-22T12:00:00Z').getTime();
    vi.setSystemTime(t0);
    repo.add({ url: 'https://w.example/', title: 'T' });
    vi.setSystemTime(t0 + 60 * 60 * 1000); // exactly at window: <= collapses (and refreshes visited_at)
    repo.add({ url: 'https://w.example/', title: 'T' });
    expect(repo.all()).toHaveLength(1);
    // +1ms past window from the refreshed visited_at → new row.
    vi.setSystemTime(t0 + 60 * 60 * 1000 + 1 + 60 * 60 * 1000);
    repo.add({ url: 'https://w.example/', title: 'T' });
    expect(repo.all()).toHaveLength(2);
    vi.useRealTimers();
  });

  it('seed-221 interleaving invariant: distinct URL count === distinct canonical keys', () => {
    const repo = mk();
    const rnd = seed(3);
    const variants = ['https://a.example/p', 'HTTPS://A.EXAMPLE:443/p', 'https://a.example/p?x=1'];
    for (let i = 0; i < 30; i++) repo.add({ url: variants[rnd()], title: 'T' });
    const keys = new Set(repo.all().map((r) => historyKey(r.url)));
    expect(keys.size).toBe(2);
    expect(repo.all().reduce((s, r) => s + r.visitCount, 0)).toBe(30);
  });

  it('removeRange is inclusive on both bounds', () => {
    const repo = mk();
    vi.useFakeTimers();
    const t0 = new Date('2026-12-22T12:00:00Z').getTime();
    vi.setSystemTime(t0); repo.add({ url: 'https://1.example/', title: '' });
    vi.setSystemTime(t0 + 10); repo.add({ url: 'https://2.example/', title: '' });
    vi.setSystemTime(t0 + 20); repo.add({ url: 'https://3.example/', title: '' });
    expect(repo.removeRange(t0, t0 + 10)).toBe(2);
    expect(repo.all()).toHaveLength(1);
    vi.useRealTimers();
  });
});
