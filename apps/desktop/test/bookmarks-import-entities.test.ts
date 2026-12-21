import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { BookmarksRepo } from '../src/main/bookmarks';

const HTML = `<DL><p>
  <DT><A HREF="https://a.example/?q=1&amp;r=2">Fish &amp; Chips &lt;Deluxe&gt;</A>
  <DT><A HREF="https://b.example/">Double &amp;lt;encoded&amp;gt;</A>
  <DT><A HREF="https://c.example/">Emoji &#128512; &#x1F600;</A>
  <DT><A HREF="https://d.example/">Bad &#x110000; &#999999999; &bogus;</A>
  <DT><A HREF="https://e.example/" ADD_DATE="1700000000">Dated</A>
</DL><p>
`;

describe('bookmark import entity decoding', () => {
  it('decodes once, handles numeric and unknown entities, ignores ADD_DATE safely', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-bment-'));
    const db = new Db(path.join(dir, 'test.db'));
    const file = path.join(dir, 'b.html');
    fs.writeFileSync(file, HTML);
    const repo = new BookmarksRepo({ db, bus: { emit() {}, on() {} } } as unknown as ConstructorParameters<typeof BookmarksRepo>[0]);
    const s = await repo.importFromHtml(file);
    expect(s.bookmarks).toBe(5);
    expect(repo.findByUrl('https://a.example/?q=1&r=2')?.title).toBe('Fish & Chips <Deluxe>');
    expect(repo.findByUrl('https://b.example/')?.title).toBe('Double &lt;encoded&gt;');
    expect(repo.findByUrl('https://c.example/')?.title).toBe('Emoji 😀 😀');
    const bad = repo.findByUrl('https://d.example/')?.title ?? '';
    expect(bad).toContain('&#x110000;');
    expect(bad).toContain('&bogus;');
    expect(repo.findByUrl('https://e.example/')?.title).toBe('Dated');
    db.close();
  });
});
