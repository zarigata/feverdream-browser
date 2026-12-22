import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Db } from '../src/main/db';
import { BookmarksRepo } from '../src/main/bookmarks';
import { HistoryRepo } from '../src/main/history';
import { Importer } from '../src/main/importer';

let home: string; let db: Db;
const ctx = () => ({ db, bookmarks: new BookmarksRepo({ db } as any), history: new HistoryRepo({ db } as any) } as any);
const profile = () => {
  const dir = path.join(home, 'Library/Application Support/Google/Chrome/Default');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-imp-home-'));
  db = new Db(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-imp-db-')), 't.db'));
  db.run('CREATE TABLE IF NOT EXISTS bookmarks (id TEXT PRIMARY KEY, url TEXT UNIQUE NOT NULL, title TEXT, favicon TEXT, folder TEXT, sort_order INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)');
  db.run('CREATE TABLE IF NOT EXISTS history (id TEXT PRIMARY KEY, url TEXT NOT NULL, title TEXT, favicon TEXT, visited_at INTEGER NOT NULL, visit_count INTEGER NOT NULL, transition TEXT)');
});
afterEach(() => { db.close(); fs.rmSync(home, { recursive: true, force: true }); });

describe('Importer bad fixtures', () => {
  it('missing profile id → error, no data touched', async () => {
    const s = await new Importer(ctx(), { homeDir: home, platform: 'darwin' }).run('chrome:nope', { passwords: false, bookmarks: true, history: true });
    expect(s.errors[0]).toMatch(/Could not find/);
    expect(s.bookmarks + s.history).toBe(0);
  });

  it('corrupt Bookmarks JSON → error, existing bookmarks intact', async () => {
    const p = profile();
    fs.writeFileSync(path.join(p, 'Bookmarks'), '{not json');
    ctx().bookmarks.add({ url: 'https://keep.example/', title: 'Keep' });
    const imp = new Importer(ctx(), { homeDir: home, platform: 'darwin' });
    await imp.detect();
    const detected = (await imp.detect())[0];
    const s = await imp.run(detected.id, { passwords: false, bookmarks: true, history: false });
    expect(s.errors.some((e) => e.includes('Failed to parse bookmarks'))).toBe(true);
    expect(ctx().bookmarks.list()).toHaveLength(1);
    expect(ctx().bookmarks.list()[0].url).toBe('https://keep.example/');
  });

  it('empty roots and non-HTTP node skipped, valid node imported', async () => {
    const p = profile();
    fs.writeFileSync(path.join(p, 'Bookmarks'), JSON.stringify({ roots: { bookmark_bar: { type: 'folder', name: 'Bar', children: [{ type: 'url', name: 'FTP', url: 'ftp://x.example/' }, { type: 'url', name: 'Good', url: 'https://good.example/' }] }, other: { type: 'folder', children: 'not-array' } } }));
    const imp = new Importer(ctx(), { homeDir: home, platform: 'darwin' });
    const detected = (await imp.detect())[0];
    const s = await imp.run(detected.id, { passwords: false, bookmarks: true, history: false });
    expect(s.bookmarks).toBe(1);
    expect(s.skipped).toBe(1);
    expect(s.errors.some((e) => e.includes('children must be an array'))).toBe(true);
    expect(ctx().bookmarks.list()[0].url).toBe('https://good.example/');
  });

  it('missing History file → error only; garbage History → read error, history intact', async () => {
    const p = profile();
    fs.writeFileSync(path.join(p, 'Bookmarks'), JSON.stringify({ roots: {} }));
    ctx().history.add({ url: 'https://keep.example/', title: 'Keep' });
    const imp = new Importer(ctx(), { homeDir: home, platform: 'darwin' });
    const detected = (await imp.detect())[0];
    const s1 = await imp.run(detected.id, { passwords: false, bookmarks: false, history: true });
    expect(s1.errors.some((e) => e.includes('History database not found'))).toBe(true);
    expect(ctx().history.all()).toHaveLength(1);
    fs.writeFileSync(path.join(p, 'History'), 'garbage bytes, not sqlite');
    const s2 = await imp.run(detected.id, { passwords: false, bookmarks: false, history: true });
    expect(s2.errors.some((e) => e.includes('Failed to read history database'))).toBe(true);
    expect(ctx().history.all()).toHaveLength(1);
    expect(ctx().history.all()[0].url).toBe('https://keep.example/');
  });

  it('valid History: BigInt chrome time converts; re-run idempotent', async () => {
    const p = profile();
    fs.writeFileSync(path.join(p, 'Bookmarks'), JSON.stringify({ roots: {} }));
    const src = new DatabaseSync(path.join(p, 'History'));
    src.exec('CREATE TABLE urls (url TEXT, title TEXT, last_visit_time INTEGER, visit_count INTEGER)');
    // 13348536000000000 µs since 1601 == 2023-12-31T22:40:00Z (µs/1000 − offset)
    src.prepare('INSERT INTO urls VALUES (?,?,?,?)').run('https://old.example/', 'Old', 13348536000000000n, 3n);
    src.close();
    const imp = new Importer(ctx(), { homeDir: home, platform: 'darwin' });
    const detected = (await imp.detect())[0];
    const s1 = await imp.run(detected.id, { passwords: false, bookmarks: false, history: true });
    expect(s1.history).toBe(1);
    expect(ctx().history.all()[0].visitedAt).toBe(1704062400000);
    expect(ctx().history.all()[0].visitCount).toBe(3);
    const s2 = await imp.run(detected.id, { passwords: false, bookmarks: false, history: true });
    expect(s2.history).toBe(0);
    expect(s2.skipped).toBe(1);
    expect(ctx().history.all()).toHaveLength(1);
  });
});
