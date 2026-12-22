import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { BookmarksRepo } from '../src/main/bookmarks';
import type { AppContext } from '../src/main/contracts';

const dirs: string[] = [];
const dbs: Db[] = [];

function openRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-bmu-'));
  dirs.push(dir);
  const db = new Db(path.join(dir, 'test.db'));
  dbs.push(db);
  return new BookmarksRepo({ db } as unknown as AppContext);
}

afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

describe('BookmarksRepo upsert vs fresh-add sequence convergence', () => {
  it('both sequences end with the same URL set and unique, monotonic orders', () => {
    // Sequence A: a, b, c in order.
    const repoA = openRepo();
    const aA = repoA.add({ url: 'https://a.example/', title: 'A' });
    const bA = repoA.add({ url: 'https://b.example/', title: 'B' });
    const cA = repoA.add({ url: 'https://c.example/', title: 'C' });

    // Sequence B: c, b, a; then remove a and re-add it (fresh row, MAX+1),
    // and upsert b via a case/port variant (must keep b's position/id).
    const repoB = openRepo();
    const cB = repoB.add({ url: 'https://c.example/', title: 'C' });
    const bB = repoB.add({ url: 'https://b.example/', title: 'B' });
    const aB = repoB.add({ url: 'https://a.example/', title: 'A' });
    repoB.remove(aB.id);
    const aB2 = repoB.add({ url: 'https://a.example/', title: 'A-readded' });
    const bB2 = repoB.add({ url: 'HTTPS://B.EXAMPLE:443/', title: 'B-upserted' });

    const urlsOf = (repo: BookmarksRepo) => repo.list().map((x) => x.url).sort();
    expect(urlsOf(repoA)).toEqual(['https://a.example/', 'https://b.example/', 'https://c.example/']);
    expect(urlsOf(repoB)).toEqual(urlsOf(repoA));
    expect(repoA.list()).toHaveLength(3);
    expect(repoB.list()).toHaveLength(3);

    // Orders unique in both; B: c=0, b=1, a-readded=2 — removing a (order 2)
    // lowers MAX to 1, so the fresh row takes MAX+1 = 2, not 3.
    expect(repoA.list().map((x) => x.order)).toEqual([0, 1, 2]);
    expect(repoB.list().map((x) => x.order)).toEqual([0, 1, 2]);
    expect(repoB.list().map((x) => x.id)).toEqual([cB.id, bB.id, aB2.id]);
    expect(aB2.id).not.toBe(aB.id);

    // Upsert kept b's id and position, updated its title.
    expect(bB2.id).toBe(bB.id);
    expect(repoB.list()[1]!.title).toBe('B-upserted');
    expect(repoB.list()[1]!.url).toBe('https://b.example/');

    // Fixed-seed invariant: both lists are sorted by (order, createdAt).
    for (const repo of [repoA, repoB]) {
      const list = repo.list();
      for (let i = 1; i < list.length; i++) {
        expect(list[i]!.order > list[i - 1]!.order || list[i]!.createdAt >= list[i - 1]!.createdAt).toBe(true);
      }
    }
    // A keeps its original insertion order.
    expect(repoA.list().map((x) => x.id)).toEqual([aA.id, bA.id, cA.id]);
  });

  it('legacy raw row inserted directly is found after a Db restart', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-bmlegacy-'));
    dirs.push(dir);
    const dbPath = path.join(dir, 'test.db');
    const db = new Db(dbPath);
    dbs.push(db);
    // Simulate a pre-canonical-keys row: raw mixed-case URL with default port.
    db.run(
      `INSERT INTO bookmarks (id, url, title, favicon, folder, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      'legacy-1', 'HTTPS://Legacy.EXAMPLE:443/', 'Legacy', null, '', 0, 1000, 1000,
    );
    db.close();
    const db2 = new Db(dbPath);
    dbs.push(db2);
    const repo = new BookmarksRepo({ db: db2 } as unknown as AppContext);
    const found = repo.findByUrl('https://legacy.example/');
    expect(found?.id).toBe('legacy-1');
    expect(found?.title).toBe('Legacy');
    // A new add of the same canonical URL upserts the legacy row instead of duplicating.
    const added = repo.add({ url: 'https://LEGACY.example', title: 'Legacy-upserted' });
    expect(added.id).toBe('legacy-1');
    expect(repo.list()).toHaveLength(1);
    expect(repo.list()[0]!.title).toBe('Legacy-upserted');
  });

  it('update() order clamps -1 to 0 and floors 1.9 to 1', () => {
    const repo = openRepo();
    const a = repo.add({ url: 'https://a.example/', title: 'A' });
    const b = repo.add({ url: 'https://b.example/', title: 'B' });
    expect(repo.update(b.id, { order: -1 })?.order).toBe(0);
    expect(repo.update(a.id, { order: 1.9 })?.order).toBe(1);
    expect(repo.list().map((x) => x.id)).toEqual([b.id, a.id]);
  });
});
