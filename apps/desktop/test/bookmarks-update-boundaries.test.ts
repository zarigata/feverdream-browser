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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-bmu2-'));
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

describe('BookmarksRepo.update boundaries', () => {
  it('order: -1 clamps to 0, 0 stays 0, 1.9 floors to 1, NaN keeps current', () => {
    const repo = openRepo();
    const bm = repo.add({ url: 'https://a.example/', title: 'A' });
    expect(repo.update(bm.id, { order: -1 })?.order).toBe(0);
    expect(repo.update(bm.id, { order: 0 })?.order).toBe(0);
    expect(repo.update(bm.id, { order: 1.9 })?.order).toBe(1);
    expect(repo.update(bm.id, { order: 1 })?.order).toBe(1);
    expect(repo.update(bm.id, { order: NaN })?.order).toBe(1); // non-finite keeps current
    expect(repo.update(bm.id, { order: Infinity })?.order).toBe(1);
  });

  it('update of unknown id returns null and changes nothing', () => {
    const repo = openRepo();
    repo.add({ url: 'https://a.example/', title: 'A' });
    expect(repo.update('no-such-id', { title: 'X' })).toBeNull();
    expect(repo.list()).toHaveLength(1);
    expect(repo.list()[0]!.title).toBe('A');
  });

  it('unsafe URL patch returns current unchanged (blocked schemes and empty)', () => {
    const repo = openRepo();
    const bm = repo.add({ url: 'https://a.example/', title: 'A' });
    // isSafeBookmarkUrl only blocks javascript/vbscript/data/file/place and
    // empty strings — bare host-ish strings are accepted by design.
    for (const bad of ['file:///etc/passwd', 'javascript:alert(1)', 'data:text/html,hi', '']) {
      const result = repo.update(bm.id, { url: bad, title: 'changed' });
      expect(result?.url).toBe('https://a.example/');
      expect(result?.title).toBe('A'); // whole patch rejected, not just the URL
    }
  });

  it('URL clash with another bookmark returns current unchanged', () => {
    const repo = openRepo();
    const a = repo.add({ url: 'https://a.example/', title: 'A' });
    repo.add({ url: 'https://b.example/', title: 'B' });
    const result = repo.update(a.id, { url: 'HTTPS://B.EXAMPLE:443/' });
    expect(result?.url).toBe('https://a.example/');
    expect(repo.list()).toHaveLength(2);
  });

  it('reorder rejects non-permutations and renumbers 0..n-1 in given order', () => {
    const repo = openRepo();
    const a = repo.add({ url: 'https://a.example/', title: 'A' });
    const b = repo.add({ url: 'https://b.example/', title: 'B' });
    const c = repo.add({ url: 'https://c.example/', title: 'C' });
    repo.reorder([c.id, a.id, b.id]);
    expect(repo.list().map((x) => x.id)).toEqual([c.id, a.id, b.id]);
    expect(repo.list().map((x) => x.order)).toEqual([0, 1, 2]);
    repo.reorder([a.id, a.id, b.id]); // duplicate: rejected
    expect(repo.list().map((x) => x.id)).toEqual([c.id, a.id, b.id]);
    repo.reorder([a.id, b.id]); // partial: rejected
    expect(repo.list().map((x) => x.id)).toEqual([c.id, a.id, b.id]);
  });
});
