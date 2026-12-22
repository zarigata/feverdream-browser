import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { BookmarksRepo } from '../src/main/bookmarks';

let db: Db;
beforeEach(() => {
  db = new Db(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-bm-')), 't.db'));
  db.run('CREATE TABLE IF NOT EXISTS bookmarks (id TEXT PRIMARY KEY, url TEXT UNIQUE NOT NULL, title TEXT, favicon TEXT, folder TEXT, sort_order INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)');
});
afterEach(() => db.close());

const write = (html: string) => { const p = path.join(os.tmpdir(), `bm-${Date.now()}-${Math.random()}.html`); fs.writeFileSync(p, html); return p; };

describe('BookmarksRepo import/export', () => {
  it('export→import round-trip: folders, order, entities preserved; re-import skips all', async () => {
    const repo = new BookmarksRepo({ db } as any);
    repo.add({ url: 'https://a.example/x?a=1&b=2', title: 'A & <B>', folder: 'Work' });
    repo.add({ url: 'https://b.example/', title: 'Plain' });
    const file = await repo.exportFile(write('').replace(/\.html$/, '') + '.html');
    expect(file).toBeTruthy();
    const fresh = new Db(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-bm2-')), 't.db'));
    fresh.run('CREATE TABLE IF NOT EXISTS bookmarks (id TEXT PRIMARY KEY, url TEXT UNIQUE NOT NULL, title TEXT, favicon TEXT, folder TEXT, sort_order INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)');
    const repo2 = new BookmarksRepo({ db: fresh } as any);
    const s1 = await repo2.importFromHtml(file!);
    expect(s1.bookmarks).toBe(2);
    expect(s1.skipped).toBe(0);
    const rows = repo2.list();
    expect(rows.find((r) => r.url === 'https://a.example/x?a=1&b=2')?.title).toBe('A & <B>');
    expect(rows.find((r) => r.url === 'https://a.example/x?a=1&b=2')?.folder).toBe('Work');
    const s2 = await repo2.importFromHtml(file!);
    expect(s2.bookmarks).toBe(0);
    expect(s2.skipped).toBe(2);
    fresh.close();
  });

  it('tokenizer: > inside quoted href does not end tag; &amp;lt; decodes once', async () => {
    const repo = new BookmarksRepo({ db } as any);
    const html = `<DL><DT><A HREF="https://q.example/a>b">Q &amp;lt; tag</A></DL>`;
    const s = await repo.importFromHtml(write(html));
    expect(s.bookmarks).toBe(1);
    expect(repo.list()[0].url).toBe('https://q.example/a%3Eb'); // URL canonicalization encodes >; tag was read whole
    expect(repo.list()[0].title).toBe('Q &lt; tag');
  });

  it('unclosed anchor dropped; surrogate / overflow numeric entities kept literal', async () => {
    const repo = new BookmarksRepo({ db } as any);
    const html = `<DL><DT><A HREF="https://dropped.example/">Lost<DT><A HREF="https://ok.example/">&#xD800; &#1114112; &#65;</A></DL>`;
    const s = await repo.importFromHtml(write(html));
    expect(s.bookmarks).toBe(1);
    expect(repo.list()[0].url).toBe('https://ok.example/');
    expect(repo.list()[0].title).toBe('&#xD800; &#1114112; A');
  });

  it('unsafe schemes skipped; nested folder wins over FOLDER attr; non-data icon dropped', async () => {
    const repo = new BookmarksRepo({ db } as any);
    const html = `<DL><DT><H3>Outer</H3><DL><DT><A HREF="javascript:alert(1)">x</A><DT><A HREF="https://good.example/" FOLDER="Attr" ICON="https://evil/x.png">Good</A></DL></DL>`;
    const s = await repo.importFromHtml(write(html));
    expect(s.skipped).toBe(1);
    expect(s.bookmarks).toBe(1);
    expect(repo.list()[0].folder).toBe('Outer');
    expect(repo.list()[0].favicon).toBeNull();
  });

  it('reorder rejects partial, duplicate, and foreign permutations; accepts full', () => {
    const repo = new BookmarksRepo({ db } as any);
    const a = repo.add({ url: 'https://a.example/', title: 'A' });
    const b = repo.add({ url: 'https://b.example/', title: 'B' });
    repo.reorder([a.id]); // partial
    expect(repo.list().map((r) => r.id)).toEqual([a.id, b.id]);
    repo.reorder([a.id, a.id]); // duplicate
    expect(repo.list().map((r) => r.id)).toEqual([a.id, b.id]);
    repo.reorder([a.id, b.id, 'foreign']); // foreign
    expect(repo.list().map((r) => r.id)).toEqual([a.id, b.id]);
    repo.reorder([b.id, a.id]); // full
    expect(repo.list().map((r) => r.id)).toEqual([b.id, a.id]);
  });

  it('import size boundary: 32 MiB + 1 rejected, corrupt file reported not thrown', async () => {
    const repo = new BookmarksRepo({ db } as any);
    const big = write('x'.repeat(32 * 1024 * 1024 + 1));
    const s = await repo.importFromHtml(big);
    expect(s.errors[0]).toMatch(/too large/);
    expect(s.bookmarks).toBe(0);
    const missing = await repo.importFromHtml(path.join(os.tmpdir(), 'no-such-bm-222.html'));
    expect(missing.errors[0]).toMatch(/Could not read/);
    fs.rmSync(big, { force: true });
  });
});
