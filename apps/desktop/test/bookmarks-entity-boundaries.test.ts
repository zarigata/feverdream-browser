import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { BookmarksRepo } from '../src/main/bookmarks';
import type { AppContext } from '../src/main/contracts';

const dirs: string[] = [];
const dbs: Db[] = [];

afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

function importHtml(html: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-bk-ent-'));
  dirs.push(dir);
  const file = path.join(dir, 'x.html');
  fs.writeFileSync(file, html, 'utf8');
  const db = new Db(path.join(dir, 'test.db'));
  dbs.push(db);
  const repo = new BookmarksRepo({ db } as unknown as AppContext);
  return { repo, file };
}

describe('decodeEntities numeric boundaries via import', () => {
  it('surrogate and out-of-range codes stay literal instead of throwing', async () => {
    const { repo, file } = importHtml(
      '<DL><DT><A HREF="https://a.example/">Hi &#xD800; &#xDFFF; &#x110000; &#0; &#x10FFFF;</A></DL>',
    );
    const summary = await repo.importFromHtml(file);
    expect(summary.errors).toEqual([]);
    expect(summary.bookmarks).toBe(1);
    expect(repo.list()[0]!.title).toContain('&#xD800;');
    expect(repo.list()[0]!.title).toContain('&#x110000;');
    expect(repo.list()[0]!.title).toContain('&#0;');
    expect(repo.list()[0]!.title).toContain(String.fromCodePoint(0x10ffff));
  });

  it('decimal code points decode, including 65 and 128512', async () => {
    const { repo, file } = importHtml(
      '<DL><DT><A HREF="https://b.example/">A&#65;&#x1F600;</A></DL>',
    );
    await repo.importFromHtml(file);
    expect(repo.list()[0]!.title).toBe('AA\u{1F600}');
  });

  it('&amp;lt; decodes to literal &lt;, never to <', async () => {
    const { repo, file } = importHtml(
      '<DL><DT><A HREF="https://c.example/">&amp;lt;tag&amp;gt;</A></DL>',
    );
    await repo.importFromHtml(file);
    expect(repo.list()[0]!.title).toBe('&lt;tag&gt;');
  });
});
