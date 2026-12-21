import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { BookmarksRepo } from '../src/main/bookmarks';

function makeRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-bmupd-'));
  const db = new Db(path.join(dir, 'test.db'));
  const repo = new BookmarksRepo({ db, bus: { emit() {}, on() {} } } as unknown as ConstructorParameters<typeof BookmarksRepo>[0]);
  return { db, repo };
}

describe('BookmarksRepo.update safety', () => {
  it('clamps order: -1 → 0, 2.9 → 2, NaN keeps current', () => {
    const { repo } = makeRepo();
    const b = repo.add({ url: 'https://a.example/', title: 'A' });
    expect(repo.update(b.id, { order: -1 })?.order).toBe(0);
    expect(repo.update(b.id, { order: 2.9 })?.order).toBe(2);
    expect(repo.update(b.id, { order: Number.NaN })?.order).toBe(2);
  });
  it('stores the canonical key for a case/port variant URL', () => {
    const { db, repo } = makeRepo();
    const b = repo.add({ url: 'https://a.example/', title: 'A' });
    repo.update(b.id, { url: 'HTTPS://A.EXAMPLE:443/' });
    expect(db.all<{ url: string }>('SELECT url FROM bookmarks')[0].url).toBe('https://a.example/');
  });
  it('rejects a dangerous URL and a clash with another bookmark', () => {
    const { repo } = makeRepo();
    const a = repo.add({ url: 'https://a.example/', title: 'A' });
    const b = repo.add({ url: 'https://b.example/', title: 'B' });
    expect(repo.update(a.id, { url: 'javascript:alert(1)' })?.url).toBe('https://a.example/');
    expect(repo.update(b.id, { url: 'https://a.example/' })?.url).toBe('https://b.example/');
  });
});
