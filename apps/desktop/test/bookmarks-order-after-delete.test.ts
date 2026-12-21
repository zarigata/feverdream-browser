import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { BookmarksRepo } from '../src/main/bookmarks';

function makeRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-bmord-'));
  const db = new Db(path.join(dir, 'test.db'));
  const repo = new BookmarksRepo({ db, bus: { emit() {}, on() {} } } as unknown as ConstructorParameters<typeof BookmarksRepo>[0]);
  return { db, repo };
}

describe('BookmarksRepo sort_order after deletes', () => {
  it('deleting the last row then adding reuses MAX+1 without duplicates', () => {
    const { db, repo } = makeRepo();
    repo.add({ url: 'https://a.example/', title: 'A' });
    repo.add({ url: 'https://b.example/', title: 'B' });
    repo.add({ url: 'https://c.example/', title: 'C' });
    const last = repo.list()[2];
    repo.remove(last.id);
    repo.add({ url: 'https://d.example/', title: 'D' });
    const orders = db.all<{ sort_order: number }>('SELECT sort_order FROM bookmarks ORDER BY sort_order').map((r) => r.sort_order);
    expect(orders).toEqual([0, 1, 2]);
    expect(new Set(orders).size).toBe(orders.length);
    db.close();
  });
  it('deleting a middle row then adding appends at the end (no gap reuse)', () => {
    const { db, repo } = makeRepo();
    repo.add({ url: 'https://a.example/', title: 'A' });
    repo.add({ url: 'https://b.example/', title: 'B' });
    repo.add({ url: 'https://c.example/', title: 'C' });
    repo.remove(repo.list()[1].id);
    const added = repo.add({ url: 'https://d.example/', title: 'D' });
    expect(added.order).toBe(3);
    expect(repo.list().map((b) => b.url)).toEqual(['https://a.example/', 'https://c.example/', 'https://d.example/']);
    db.close();
  });
});
