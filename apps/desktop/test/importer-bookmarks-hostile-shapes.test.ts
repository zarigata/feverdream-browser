import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { BookmarksRepo } from '../src/main/bookmarks';
import { HistoryRepo } from '../src/main/history';
import { Importer } from '../src/main/importer';
import type { AppContext } from '../src/main/contracts';

const cleanup: (() => void)[] = [];
afterEach(() => { for (const f of cleanup.splice(0)) f(); });

function setup(bookmarksContent: string) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-home-h-'));
  const profile = path.join(home, '.config', 'google-chrome', 'Default');
  fs.mkdirSync(profile, { recursive: true });
  fs.writeFileSync(path.join(profile, 'Bookmarks'), bookmarksContent);
  const db = new Db(path.join(home, 't.db'));
  cleanup.push(() => { db.close(); fs.rmSync(home, { recursive: true, force: true }); });
  const bookmarks = new BookmarksRepo({ db } as unknown as AppContext);
  const history = new HistoryRepo({ db } as unknown as AppContext);
  bookmarks.add({ url: 'https://mine.example/', title: 'Mine', folder: 'Keep', favicon: null });
  const importer = new Importer({ db, bookmarks, history, bus: { emit() {} } } as unknown as AppContext, { homeDir: home, platform: 'linux' });
  return { importer, bookmarks };
}

const run = async (importer: Importer) => {
  const [detected] = await importer.detect();
  return importer.run(detected!.id, { passwords: false, bookmarks: true, history: false });
};

describe('bookmark import: hostile shapes never throw and never touch existing bookmarks', () => {
  it('folders nested 20000 deep with a url at the bottom', async () => {
    const depth = 20000;
    const json = '{"roots":{"bookmark_bar":' + '{"type":"folder","name":"f","children":['.repeat(depth)
      + '{"type":"url","name":"Bottom","url":"https://bottom.example/"}' + ']}'.repeat(depth) + '}}';
    const { importer, bookmarks } = setup(json);
    const summary = await run(importer);
    expect(bookmarks.findByUrl('https://mine.example/')).toMatchObject({ title: 'Mine', folder: 'Keep' });
    expect(summary.bookmarks + summary.skipped + summary.errors.length).toBeGreaterThan(0);
  });

  it('wrong types everywhere: roots array, children object, name number, url number', async () => {
    const { importer, bookmarks } = setup(JSON.stringify({ roots: { bookmark_bar: { type: 'folder', children: { a: 1 } }, other: [1, 2], synced: { type: 'folder', children: [{ type: 'url', name: 5, url: 7 }, null, 'x', { type: 'url', name: null, url: 'https://ok.example/' }] } } }));
    const summary = await run(importer);
    expect(bookmarks.findByUrl('https://mine.example/')).toBeTruthy();
    expect(bookmarks.findByUrl('https://ok.example/')).toBeTruthy();
    expect(summary.errors).toEqual([
      'Failed to parse bookmarks root bookmark_bar: children must be an array',
      'Failed to parse bookmarks root other: invalid format',
    ]);
  });

  it('a 1 MB url and a 100k-char title are handled without corrupting the store', async () => {
    const longUrl = 'https://long.example/' + 'a'.repeat(1_000_000);
    const { importer, bookmarks } = setup(JSON.stringify({ roots: { bookmark_bar: { type: 'folder', children: [{ type: 'url', name: 't'.repeat(100_000), url: longUrl }, { type: 'url', name: 'After', url: 'https://after.example/' }] } } }));
    await run(importer);
    expect(bookmarks.findByUrl('https://mine.example/')).toBeTruthy();
    expect(bookmarks.findByUrl('https://after.example/')).toBeTruthy();
  });

  it('empty file and empty object import nothing and report it', async () => {
    for (const content of ['', '{}', '{"roots":null}']) {
      const { importer, bookmarks } = setup(content);
      const summary = await run(importer);
      expect(summary.bookmarks, JSON.stringify(content)).toBe(0);
      expect(bookmarks.findByUrl('https://mine.example/')).toBeTruthy();
    }
  });
});

describe('bookmark import order', () => {
  it('document order is kept: url, folder contents, url', async () => {
    const { importer, bookmarks } = setup(JSON.stringify({ roots: { bookmark_bar: { type: 'folder', children: [
      { type: 'folder', name: 'A', children: [
        { type: 'url', name: '1', url: 'https://one.example/' },
        { type: 'folder', name: 'B', children: [{ type: 'url', name: '2', url: 'https://two.example/' }] },
        { type: 'url', name: '3', url: 'https://three.example/' },
      ] },
    ] } } }));
    await run(importer);
    const ids = ['one', 'two', 'three'].map((n) => bookmarks.findByUrl(`https://${n}.example/`)!);
    expect(ids.map((b) => b.folder)).toEqual(['A', 'B', 'A']);
    expect(ids[0].createdAt <= ids[1].createdAt && ids[1].createdAt <= ids[2].createdAt).toBe(true);
  });
});
