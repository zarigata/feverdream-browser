import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { BookmarksRepo } from '../src/main/bookmarks';

const HTML = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
  <DT><H3>Folder A</H3>
  <DL><p>
    <DT><A HREF="https://example.com/">Example</A>
    <DT><A HREF="HTTPS://EXAMPLE.COM:443/">Example duplicate</A>
    <DT><A HREF="https://other.example/">Other</A>
  </DL><p>
  <DT><A HREF="https://root.example/">Root</A>
  <DT><A HREF="javascript:alert(1)">Evil</A>
</DL><p>
`;

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-bmimp-'));
  const db = new Db(path.join(dir, 'test.db'));
  const file = path.join(dir, 'bookmarks.html');
  fs.writeFileSync(file, HTML);
  const repo = new BookmarksRepo({ db, bus: { emit() {}, on() {} } } as unknown as ConstructorParameters<typeof BookmarksRepo>[0]);
  return { db, repo, file };
}

describe('BookmarksRepo.importFromHtml sequences', () => {
  it('first import: 3 unique, duplicate + evil skipped', async () => {
    const { db, repo, file } = setup();
    const s = await repo.importFromHtml(file);
    expect(s.bookmarks).toBe(3);
    expect(s.skipped).toBe(2);
    expect(repo.list()).toHaveLength(3);
    expect(repo.findByUrl('https://example.com/')?.folder).toBe('Folder A');
    db.close();
  });
  it('second import of the same file imports nothing new', async () => {
    const { db, repo, file } = setup();
    await repo.importFromHtml(file);
    const s = await repo.importFromHtml(file);
    expect(s.bookmarks).toBe(0);
    expect(s.skipped).toBe(5);
    expect(repo.list()).toHaveLength(3);
    db.close();
  });
  it('missing file reports an error, does not throw', async () => {
    const { db, repo } = setup();
    const s = await repo.importFromHtml('/nonexistent/bookmarks.html');
    expect(s.bookmarks).toBe(0);
    expect(s.errors.length).toBeGreaterThan(0);
    db.close();
  });
});
