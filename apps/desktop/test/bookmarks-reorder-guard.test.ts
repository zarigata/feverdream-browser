import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { BookmarksRepo } from '../src/main/bookmarks';

function seeded() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-bmr-'));
  const db = new Db(path.join(dir, 't.db'));
  const repo = new BookmarksRepo({ db, bus: { emit() {}, on() {} } } as never);
  const a = repo.add({ url: 'https://a.example/', title: 'A' });
  const b = repo.add({ url: 'https://b.example/', title: 'B' });
  const c = repo.add({ url: 'https://c.example/', title: 'C' });
  return { db, repo, ids: [a.id, b.id, c.id] };
}
const orderOf = (repo: BookmarksRepo) => repo.list().map((b) => b.id);

describe('BookmarksRepo.reorder permutation guard', () => {
  it('exact permutation applies', () => {
    const { db, repo, ids } = seeded();
    repo.reorder([ids[2]!, ids[0]!, ids[1]!]);
    expect(orderOf(repo)).toEqual([ids[2], ids[0], ids[1]]);
    db.close();
  });
  it('one below: missing one id is a no-op', () => {
    const { db, repo, ids } = seeded();
    repo.reorder([ids[1]!, ids[0]!]);
    expect(orderOf(repo)).toEqual(ids);
    db.close();
  });
  it('duplicate id is a no-op', () => {
    const { db, repo, ids } = seeded();
    repo.reorder([ids[0]!, ids[0]!, ids[1]!]);
    expect(orderOf(repo)).toEqual(ids);
    db.close();
  });
  it('one above: extra foreign id is a no-op', () => {
    const { db, repo, ids } = seeded();
    repo.reorder([...ids, 'foreign']);
    expect(orderOf(repo)).toEqual(ids);
    db.close();
  });
  it('empty list on empty repo is fine; empty list on non-empty is a no-op', () => {
    const { db, repo, ids } = seeded();
    repo.reorder([]);
    expect(orderOf(repo)).toEqual(ids);
    db.close();
  });
});
