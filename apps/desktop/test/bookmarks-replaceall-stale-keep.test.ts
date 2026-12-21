import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { BookmarksRepo } from '../src/main/bookmarks';
import type { Bookmark } from '../src/shared/types';

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-bmkeep-'));
  const db = new Db(path.join(dir, 't.db'));
  const repo = new BookmarksRepo({ db, bus: { emit() {}, on() {} } } as unknown as ConstructorParameters<typeof BookmarksRepo>[0]);
  const bm = (over: Partial<Bookmark>): Bookmark => ({ id: 'x', url: 'https://a.example/', title: 'A', favicon: null, folder: null, order: 0, createdAt: 1, updatedAt: 1, ...over });
  return { db, repo, bm };
}

describe('BookmarksRepo.replaceAll stale keep', () => {
  it('a record with an unsafe URL does not keep its previous row alive', () => {
    const { db, repo, bm } = setup();
    repo.replaceAll([bm({ id: 'victim', url: 'https://victim.example/' })]);
    expect(repo.list()).toHaveLength(1);
    repo.replaceAll([bm({ id: 'victim', url: 'javascript:alert(1)' })]);
    expect(repo.list()).toHaveLength(0);
    db.close();
  });
});
