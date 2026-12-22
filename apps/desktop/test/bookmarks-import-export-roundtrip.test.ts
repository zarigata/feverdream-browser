import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { BookmarksRepo } from '../src/main/bookmarks';
import type { AppContext } from '../src/main/contracts';
import type { Bookmark } from '../src/shared/types';

const dirs: string[] = [];
const dbs: Db[] = [];
const T0 = 1_700_000_000_000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});

afterEach(() => {
  vi.useRealTimers();
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

function openRepo(dir?: string) {
  dir ??= fs.mkdtempSync(path.join(os.tmpdir(), 'fd-bk-'));
  dirs.push(dir);
  const db = new Db(path.join(dir, 'test.db'));
  dbs.push(db);
  return { dir, db, repo: new BookmarksRepo({ db } as unknown as AppContext) };
}

const seed = (repo: BookmarksRepo) => {
  repo.add({ url: 'https://example.com/', title: 'Example & Friends', folder: 'Work' });
  repo.add({ url: 'https://quote.example/?q="x"', title: 'Quote "test"', folder: 'Work' });
  repo.add({ url: 'https://plain.example/', title: 'Plain' });
};

describe('BookmarksRepo export/import round-trip', () => {
  it('export -> import into a fresh DB preserves URLs, titles, folders', async () => {
    const { repo } = openRepo();
    seed(repo);
    const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-bk-out-')), 'b.html');
    expect(await repo.exportFile(out)).toBe(out);
    const { repo: repo2 } = openRepo();
    const summary = await repo2.importFromHtml(out);
    expect(summary.bookmarks).toBe(3);
    expect(summary.skipped).toBe(0);
    const got = repo2.list().map(({ url, title, folder }) => ({ url, title, folder }));
    // Export writes unfiled first, then folder blocks, so import order differs
    // from the original sort_order; assert the same set with canonical URLs
    // (the quote is percent-encoded by bookmarkKey on import).
    expect(got).toEqual([
      { url: 'https://plain.example/', title: 'Plain', folder: null },
      { url: 'https://example.com/', title: 'Example & Friends', folder: 'Work' },
      { url: 'https://quote.example/?q=%22x%22', title: 'Quote "test"', folder: 'Work' },
    ]);
  });

  it('importing the same file twice skips all (dedupe by canonical URL)', async () => {
    const { repo } = openRepo();
    seed(repo);
    const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-bk-out2-')), 'b.html');
    await repo.exportFile(out);
    const { repo: repo2 } = openRepo();
    expect((await repo2.importFromHtml(out)).bookmarks).toBe(3);
    const second = await repo2.importFromHtml(out);
    expect(second.bookmarks).toBe(0);
    expect(second.skipped).toBe(3);
  });

  it('import skips blocked schemes and anchors without closing </A>', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-bk-bad-'));
    dirs.push(dir);
    const file = path.join(dir, 'bad.html');
    fs.writeFileSync(file, `<DL>
<DT><A HREF="https://ok.example/">OK</A>
<DT><A HREF="javascript:alert(1)">Bad</A>
<DT><A HREF="data:text/html,x">Bad2</A>
<DT><A HREF="https://unclosed.example/">NoClose
<DT><A HREF="https://after.example/">After</A>
</DL>`, 'utf8');
    const { repo } = openRepo();
    const summary = await repo.importFromHtml(file);
    expect(summary.bookmarks).toBe(2);
    expect(summary.skipped).toBe(2);
    expect(repo.list().map((b) => b.url)).toEqual(['https://ok.example/', 'https://after.example/']);
  });

  it('missing import file reports an error, not a throw', async () => {
    const { repo } = openRepo();
    const summary = await repo.importFromHtml('/nope/does-not-exist.html');
    expect(summary.bookmarks).toBe(0);
    expect(summary.errors).toHaveLength(1);
  });
});

describe('BookmarksRepo replaceAll / update clashes', () => {
  it('replaceAll dedupes by canonical key and prunes unsafe records', () => {
    const { repo } = openRepo();
    repo.add({ url: 'https://old.example/', title: 'old' });
    const mk = (id: string, url: string): Bookmark => ({
      id, url, title: url, favicon: null, folder: null, order: 0, createdAt: T0, updatedAt: T0,
    });
    repo.replaceAll([
      mk('a', 'HTTPS://Example.COM:443/'),
      mk('b', 'https://example.com/'), // duplicate canonical key -> dropped
      mk('c', 'javascript:alert(1)'), // unsafe -> dropped, must not keep old row alive
    ]);
    expect(repo.list().map((b) => b.id)).toEqual(['a']);
    expect(repo.list()[0]!.url).toBe('https://example.com/');
  });

  it('update colliding with another bookmark returns current unchanged', () => {
    const { repo } = openRepo();
    const a = repo.add({ url: 'https://a.example/', title: 'A' });
    const b = repo.add({ url: 'https://b.example/', title: 'B' });
    expect(repo.update(b.id, { url: 'https://a.example/' })).toMatchObject({ id: b.id, url: 'https://b.example/' });
    expect(repo.update(b.id, { url: 'javascript:x' })).toMatchObject({ id: b.id });
    expect(repo.findById(a.id)?.url).toBe('https://a.example/');
  });

  it('restart preserves list order and canonical URLs', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-bk-r-'));
    const { db, repo } = openRepo(dir);
    seed(repo);
    db.close();
    const { repo: repo2 } = openRepo(dir);
    expect(repo2.list().map((b) => b.url)).toEqual([
      'https://example.com/',
      'https://quote.example/?q=%22x%22',
      'https://plain.example/',
    ]);
  });
});
