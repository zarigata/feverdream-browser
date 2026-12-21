import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { BookmarksRepo } from '../src/main/bookmarks';

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-bmbad-'));
  const db = new Db(path.join(dir, 'test.db'));
  const repo = new BookmarksRepo({ db, bus: { emit() {}, on() {} } } as unknown as ConstructorParameters<typeof BookmarksRepo>[0]);
  repo.add({ url: 'https://keep.example/', title: 'Keep me' });
  return { db, repo, dir };
}

describe('BookmarksRepo.importFromHtml bad inputs', () => {
  it('empty file imports nothing, keeps existing data', async () => {
    const { db, repo, dir } = setup();
    const f = path.join(dir, 'empty.html');
    fs.writeFileSync(f, '');
    const s = await repo.importFromHtml(f);
    expect(s.bookmarks).toBe(0);
    expect(repo.list()).toHaveLength(1);
    db.close();
  });
  it('garbage text imports nothing', async () => {
    const { db, repo, dir } = setup();
    const f = path.join(dir, 'garbage.html');
    fs.writeFileSync(f, 'not html at all <<< >>>');
    const s = await repo.importFromHtml(f);
    expect(s.bookmarks).toBe(0);
    expect(repo.list()).toHaveLength(1);
    db.close();
  });
  it('truncated anchor without </A> is ignored', async () => {
    const { db, repo, dir } = setup();
    const f = path.join(dir, 'trunc.html');
    fs.writeFileSync(f, '<DL><DT><A HREF="https://good.example/">Good</A><DT><A HREF="https://cut.example/">Cut');
    const s = await repo.importFromHtml(f);
    expect(s.bookmarks).toBe(1);
    expect(repo.findByUrl('https://good.example/')).not.toBeNull();
    expect(repo.findByUrl('https://cut.example/')).toBeNull();
    db.close();
  });
  it('directory path reports an error, does not throw', async () => {
    const { db, repo, dir } = setup();
    const s = await repo.importFromHtml(dir);
    expect(s.bookmarks).toBe(0);
    expect(s.errors.length).toBeGreaterThan(0);
    expect(repo.list()).toHaveLength(1);
    db.close();
  });
});
