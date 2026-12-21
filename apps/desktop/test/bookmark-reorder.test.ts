import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { BookmarksRepo } from '../src/main/bookmarks';

function makeRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-bmreorder-'));
  const db = new Db(path.join(dir, 'test.db'));
  const ctx = { db, bus: { emit() {}, on() {} } } as unknown as ConstructorParameters<typeof BookmarksRepo>[0];
  const repo = new BookmarksRepo(ctx);
  repo.add({ url: 'https://a.example/', title: 'A' });
  repo.add({ url: 'https://b.example/', title: 'B' });
  repo.add({ url: 'https://c.example/', title: 'C' });
  const ids = db.all<{ id: string }>('SELECT id FROM bookmarks ORDER BY sort_order').map((r) => r.id);
  const orders = () => db.all<{ sort_order: number }>('SELECT sort_order FROM bookmarks ORDER BY sort_order').map((r) => r.sort_order);
  return { db, repo, ids, orders };
}

describe('BookmarksRepo.reorder', () => {
  it('full permutation renumbers to 0..n-1', () => {
    const { repo, ids, orders } = makeRepo();
    repo.reorder([ids[2], ids[0], ids[1]]);
    expect(orders()).toEqual([0, 1, 2]);
    expect(repo.list().map((b) => b.id)).toEqual([ids[2], ids[0], ids[1]]);
  });
  it('partial list is a no-op (no duplicate orders)', () => {
    const { repo, ids, orders } = makeRepo();
    repo.reorder([ids[1], ids[0]]);
    expect(orders()).toEqual([0, 1, 2]);
    expect(repo.list().map((b) => b.id)).toEqual(ids);
  });
  it('duplicate ids are a no-op', () => {
    const { repo, ids, orders } = makeRepo();
    repo.reorder([ids[0], ids[0], ids[1]]);
    expect(orders()).toEqual([0, 1, 2]);
    expect(repo.list().map((b) => b.id)).toEqual(ids);
  });
  it('foreign id is a no-op', () => {
    const { repo, ids, orders } = makeRepo();
    repo.reorder([ids[0], ids[1], 'not-an-id']);
    expect(orders()).toEqual([0, 1, 2]);
  });
});
