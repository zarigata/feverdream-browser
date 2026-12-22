import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { BookmarksRepo } from '../src/main/bookmarks';
import type { AppContext } from '../src/main/contracts';
import type { Bookmark } from '../src/shared/types';

const dirs: string[] = [];
let db: Db | undefined;

function openRepo(dir: string) {
  db = new Db(path.join(dir, 'test.db'));
  return new BookmarksRepo({ db } as unknown as AppContext);
}

function seedThree(repo: BookmarksRepo) {
  const a = repo.add({ url: 'https://a.example/', title: 'A' });
  const b = repo.add({ url: 'https://b.example/', title: 'B' });
  const c = repo.add({ url: 'https://c.example/', title: 'C' });
  return [a, b, c];
}

afterEach(() => {
  db?.close();
  db = undefined;
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

describe('BookmarksRepo sequence equivalence (fixed seed)', () => {
  it('add-then-reorder and reorder-then-add converge to the same ordered list', () => {
    // Path A: add a,b,c then reorder to [c,a,b].
    const dirA = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-bm-a-'));
    dirs.push(dirA);
    const repoA = openRepo(dirA);
    const [a, b, c] = seedThree(repoA);
    repoA.reorder([c.id, a.id, b.id]);
    const orderA = repoA.list().map((x) => x.url);

    // Path B: add in target order c,a,b directly.
    const dirB = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-bm-b-'));
    dirs.push(dirB);
    const repoB = openRepo(dirB);
    repoB.add({ url: 'https://c.example/', title: 'C' });
    repoB.add({ url: 'https://a.example/', title: 'A' });
    repoB.add({ url: 'https://b.example/', title: 'B' });
    const orderB = repoB.list().map((x) => x.url);

    expect(orderA).toEqual(['https://c.example/', 'https://a.example/', 'https://b.example/']);
    expect(orderB).toEqual(orderA);
    db!.close();
    db = undefined;
  });

  it('reorder with partial, duplicate or foreign lists is a no-op (state unchanged)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-bm-'));
    dirs.push(dir);
    const repo = openRepo(dir);
    const [a, b, c] = seedThree(repo);
    const before = repo.list().map((x) => [x.id, x.order] as const);
    repo.reorder([a.id, b.id]); // partial
    repo.reorder([a.id, a.id, b.id]); // duplicate
    repo.reorder([a.id, b.id, 'foreign']); // foreign
    repo.reorder([a.id, b.id, c.id, 'extra']); // wrong length
    expect(repo.list().map((x) => [x.id, x.order] as const)).toEqual(before);
  });

  it('replaceAll dedupes by canonical URL with first-wins semantics, regardless of id', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-bm1-'));
    dirs.push(dir);
    const repo = openRepo(dir);
    repo.add({ url: 'https://old.example/', title: 'Old' });
    const recs: Bookmark[] = [
      { id: '1', url: 'https://dup.example/', title: 'First', order: 0, createdAt: 1, updatedAt: 1 },
      { id: '2', url: 'https://DUP.example:443/', title: 'Second', order: 1, createdAt: 2, updatedAt: 2 },
      { id: '3', url: 'https://other.example/', title: 'Other', order: 2, createdAt: 3, updatedAt: 3 },
    ];
    repo.replaceAll(recs);
    const list = repo.list();
    expect(list).toHaveLength(2);
    expect(list.find((x) => x.id === '1')?.title).toBe('First');
    expect(list.some((x) => x.id === '2')).toBe(false);
    expect(list.some((x) => x.url.includes('old.example'))).toBe(false); // pruned
  });

  it('replaceAll with only unsafe records clears the table (keepIds empty)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-bm2-'));
    dirs.push(dir);
    const repo = openRepo(dir);
    repo.add({ url: 'https://a.example/', title: 'A' });
    repo.replaceAll([
      { id: 'x', url: 'javascript:alert(1)', title: 'Bad', order: 0, createdAt: 1, updatedAt: 1 },
    ] as Bookmark[]);
    expect(repo.list()).toEqual([]);
  });

  it('replaceAll is idempotent: applying the same payload twice yields identical state', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-bm3-'));
    dirs.push(dir);
    const repo = openRepo(dir);
    const recs: Bookmark[] = [
      { id: '1', url: 'https://a.example/', title: 'A', order: 0, createdAt: 10, updatedAt: 10 },
      { id: '2', url: 'https://b.example/', title: 'B', order: 1, createdAt: 20, updatedAt: 20 },
    ];
    repo.replaceAll(recs);
    const first = JSON.stringify(repo.list());
    repo.replaceAll(recs);
    expect(JSON.stringify(repo.list())).toBe(first);
  });

  it('add() with a canonical-variant URL updates the existing row instead of duplicating', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-bm4-'));
    dirs.push(dir);
    const repo = openRepo(dir);
    const first = repo.add({ url: 'https://example.com:443/', title: 'First' });
    const second = repo.add({ url: 'HTTPS://EXAMPLE.COM/', title: 'Renamed' });
    expect(second.id).toBe(first.id);
    expect(repo.list()).toHaveLength(1);
    expect(repo.list()[0].title).toBe('Renamed');
  });
});
