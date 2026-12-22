import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { BookmarksRepo } from '../src/main/bookmarks';

let db: Db;
const mk = () => new BookmarksRepo({ db } as any);
beforeEach(() => {
  db = new Db(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-bmk255-')), 't.db'));
  db.run(`CREATE TABLE IF NOT EXISTS bookmarks (
    id TEXT PRIMARY KEY, url TEXT NOT NULL, title TEXT, favicon TEXT,
    folder TEXT, sort_order INTEGER NOT NULL, created_at INTEGER, updated_at INTEGER)`);
  db.run('CREATE UNIQUE INDEX IF NOT EXISTS idx_bookmarks_url ON bookmarks(url)');
});
afterEach(() => db.close());

describe('BookmarksRepo order boundaries 255', () => {
  it('add assigns order 0,1,2 from empty (MAX -1 +1)', () => {
    const repo = mk();
    const a = repo.add({ url: 'https://a.example/', title: 'A' });
    const b = repo.add({ url: 'https://b.example/', title: 'B' });
    expect(a.order).toBe(0);
    expect(b.order).toBe(1);
    expect(repo.list().map((x) => x.order)).toEqual([0, 1]);
  });

  it('update order: -1 → 0, 0.9 → 0, 2.9 → 2, NaN keeps current', () => {
    const repo = mk();
    const a = repo.add({ url: 'https://a.example/', title: 'A' });
    expect(repo.update(a.id, { order: -1 })?.order).toBe(0);
    expect(repo.update(a.id, { order: 0.9 })?.order).toBe(0);
    expect(repo.update(a.id, { order: 2.9 })?.order).toBe(2);
    expect(repo.update(a.id, { order: NaN })?.order).toBe(2);
  });

  it('reorder full permutation renumbers; partial/duplicate/foreign no-op', () => {
    const repo = mk();
    const ids = ['A', 'B', 'C'].map((n) => repo.add({ url: `https://${n.toLowerCase()}.example/`, title: n }).id);
    repo.reorder([ids[2], ids[0], ids[1]]);
    expect(repo.list().map((x) => x.id)).toEqual([ids[2], ids[0], ids[1]]);
    expect(repo.list().map((x) => x.order)).toEqual([0, 1, 2]);
    repo.reorder([ids[0], ids[1]]);
    expect(repo.list().map((x) => x.id)).toEqual([ids[2], ids[0], ids[1]]);
    repo.reorder([ids[0], ids[0], ids[1]]);
    expect(repo.list().map((x) => x.id)).toEqual([ids[2], ids[0], ids[1]]);
    repo.reorder([ids[0], ids[1], 'foreign']);
    expect(repo.list().map((x) => x.id)).toEqual([ids[2], ids[0], ids[1]]);
  });

  it('unsafe URL rejected on add; update to unsafe keeps current', () => {
    const repo = mk();
    expect(() => repo.add({ url: 'javascript:alert(1)', title: 'X' })).toThrow('Unsafe');
    const a = repo.add({ url: 'https://a.example/', title: 'A' });
    expect(repo.update(a.id, { url: 'data:text/plain,x' })?.url).toBe('https://a.example/');
  });
});
