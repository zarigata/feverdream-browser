import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { BookmarksRepo } from '../src/main/bookmarks';
import type { Bookmark } from '../src/shared/types';

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-bmreplace-'));
  const db = new Db(path.join(dir, 't.db'));
  const repo = new BookmarksRepo({ db, bus: { emit() {}, on() {} } } as unknown as ConstructorParameters<typeof BookmarksRepo>[0]);
  const bm = (over: Partial<Bookmark>): Bookmark => ({ id: 'x', url: 'https://a.example/', title: 'A', favicon: null, folder: null, order: 0, createdAt: 1, updatedAt: 1, ...over });
  return { db, repo, bm };
}

describe('BookmarksRepo.replaceAll duplicate handling', () => {
  it('same URL with different ids in one payload does not throw', () => {
    const { db, repo, bm } = setup();
    expect(() => repo.replaceAll([
      bm({ id: 'one', url: 'https://dup.example/' }),
      bm({ id: 'two', url: 'https://dup.example/' }),
    ])).not.toThrow();
    expect(repo.list().filter((b) => b.url === 'https://dup.example/')).toHaveLength(1);
    db.close();
  });
  it('case/port variants of one URL collapse to a single canonical row', () => {
    const { db, repo, bm } = setup();
    repo.replaceAll([
      bm({ id: 'one', url: 'HTTPS://DUP.EXAMPLE:443/' }),
      bm({ id: 'two', url: 'https://dup.example/' }),
    ]);
    expect(repo.list()).toHaveLength(1);
    expect(repo.list()[0].url).toBe('https://dup.example/');
    db.close();
  });
});
