import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { BookmarksRepo } from '../src/main/bookmarks';

function makeRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-bmseq-'));
  const db = new Db(path.join(dir, 'test.db'));
  const ctx = { db, bus: { emit() {}, on() {} } } as unknown as ConstructorParameters<typeof BookmarksRepo>[0];
  return { db, repo: new BookmarksRepo(ctx) };
}

describe('BookmarksRepo.add repeated-input invariants', () => {
  it('5 identical adds → one row, title updated, order stable', () => {
    const { db, repo } = makeRepo();
    let first = repo.add({ url: 'https://example.com/', title: 'First' });
    for (let i = 0; i < 4; i++) first = repo.add({ url: 'https://example.com/', title: `T${i}` });
    const rows = db.all<{ id: string; title: string; sort_order: number }>('SELECT id, title, sort_order FROM bookmarks');
    expect(rows).toHaveLength(1);
    expect(rows[0].title).toBe('T3');
    expect(first.order).toBe(0);
  });
  it('canonical variants (case/port/trailing slash) dedupe to one row', () => {
    const { db, repo } = makeRepo();
    repo.add({ url: 'https://EXAMPLE.com:443/', title: 'A' });
    repo.add({ url: 'https://example.com/', title: 'B' });
    repo.add({ url: 'https://example.com', title: 'C' });
    const rows = db.all<{ url: string }>('SELECT url FROM bookmarks');
    expect(rows).toHaveLength(1);
    expect(rows[0].url).toBe('https://example.com/');
  });
  it('distinct URLs get distinct, increasing sort_order', () => {
    const { db, repo } = makeRepo();
    repo.add({ url: 'https://a.example/', title: 'A' });
    repo.add({ url: 'https://b.example/', title: 'B' });
    repo.add({ url: 'https://c.example/', title: 'C' });
    const orders = db.all<{ sort_order: number }>('SELECT sort_order FROM bookmarks ORDER BY sort_order').map((r) => r.sort_order);
    expect(orders).toEqual([0, 1, 2]);
  });
});
