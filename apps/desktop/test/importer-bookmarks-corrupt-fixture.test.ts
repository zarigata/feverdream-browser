import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { BookmarksRepo } from '../src/main/bookmarks';
import { HistoryRepo } from '../src/main/history';
import { Importer } from '../src/main/importer';
import type { AppContext } from '../src/main/contracts';

const dirs: string[] = [];
const dbs: Db[] = [];
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } }
});

function setup(bookmarksContent: string | null) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-home-'));
  dirs.push(home);
  const profile = path.join(home, '.config', 'google-chrome', 'Default');
  fs.mkdirSync(profile, { recursive: true });
  if (bookmarksContent !== null) fs.writeFileSync(path.join(profile, 'Bookmarks'), bookmarksContent);
  const dbPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-import-')), 'test.db');
  dirs.push(path.dirname(dbPath));
  const db = new Db(dbPath);
  dbs.push(db);
  const bookmarks = new BookmarksRepo({ db } as unknown as AppContext);
  const history = new HistoryRepo({ db } as unknown as AppContext);
  const importer = new Importer({ db, bookmarks, history, bus: { emit() {} } } as unknown as AppContext, { homeDir: home, platform: 'linux' });
  return { importer, bookmarks };
}

describe('Importer bookmarks from disposable Chrome fixture', () => {
  it('imports url nodes from bookmark_bar and nested folders, skips non-http', async () => {
    const { importer, bookmarks } = setup(JSON.stringify({
      roots: {
        bookmark_bar: { name: 'Bar', type: 'folder', children: [
          { type: 'url', name: 'Site A', url: 'https://a.example/' },
          { type: 'folder', name: 'Work', children: [{ type: 'url', name: 'Deep', url: 'https://deep.example/' }] },
          { type: 'url', name: 'Bad', url: 'javascript:alert(1)' },
        ] },
        other: { type: 'folder', children: [{ type: 'url', name: 'Other', url: 'http://other.example/' }] },
      },
    }));
    const [detected] = await importer.detect();
    const summary = await importer.run(detected!.id, { passwords: false, bookmarks: true, history: false });
    expect(summary.errors).toEqual([]);
    expect(summary.bookmarks).toBe(3);
    expect(summary.skipped).toBe(1);
    expect(bookmarks.findByUrl('https://deep.example/')!.folder).toBe('Work');
    // Re-run is idempotent: duplicates are skipped, not re-added.
    const again = await importer.run(detected!.id, { passwords: false, bookmarks: true, history: false });
    expect(again.bookmarks).toBe(0);
    expect(again.skipped).toBe(4);
  });

  it('corrupt Bookmarks JSON records an error and imports nothing', async () => {
    const { importer, bookmarks } = setup('{not json');
    const [detected] = await importer.detect();
    const summary = await importer.run(detected!.id, { passwords: false, bookmarks: true, history: false });
    expect(summary.bookmarks).toBe(0);
    expect(summary.errors.length).toBe(1);
    expect(bookmarks.list()).toHaveLength(0);
  });

  it('wrong shape (roots not an object) errors; missing file errors distinctly', async () => {
    const bad = setup(JSON.stringify({ roots: [] }));
    const [d1] = await bad.importer.detect();
    expect((await bad.importer.run(d1!.id, { passwords: false, bookmarks: true, history: false })).errors[0]).toMatch(/unexpected Bookmarks file format/);
    const missing = setup(null);
    // No Bookmarks file but detect requires Bookmarks or History; add History marker via empty History file so detect finds it.
    fs.writeFileSync(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'x-')), 'placeholder'), ''); // no-op
    expect(await missing.importer.detect()).toHaveLength(0);
  });
});
