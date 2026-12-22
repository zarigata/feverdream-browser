import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { BookmarksRepo } from '../src/main/bookmarks';
import { HistoryRepo } from '../src/main/history';
import { Importer } from '../src/main/importer';

const dbs: Db[] = [];
let home: string;

function makeCtx(dbFile: string) {
  const db = new Db(dbFile);
  dbs.push(db);
  const ctx: any = { db };
  ctx.bookmarks = new BookmarksRepo(ctx);
  ctx.history = new HistoryRepo(ctx);
  return ctx;
}
function writeBookmarks(profile: string, json: unknown) {
  fs.writeFileSync(path.join(profile, 'Bookmarks'), typeof json === 'string' ? json : JSON.stringify(json));
}
const good = {
  roots: {
    bookmark_bar: { type: 'folder', name: 'Bookmarks Bar', children: [
      { type: 'url', name: 'GitHub', url: 'https://github.com' },
      { type: 'folder', name: 'Dev', children: [
        { type: 'url', name: 'MDN', url: 'https://developer.mozilla.org' },
        { type: 'url', name: 'Bad', url: 'javascript:alert(1)' },
      ] },
    ] },
    other: { type: 'folder', name: 'Other', children: [
      { type: 'url', name: 'No URL' },
      { type: 'url', name: 'Dup', url: 'https://github.com' },
    ] },
  },
};
afterEach(() => { for (const d of dbs.splice(0)) d.close(); fs.rmSync(home, { recursive: true, force: true }); });

describe('Importer fixture 268', () => {
  it('detects chrome profile, imports valid nested bookmarks, skips bad/dup, idempotent', async () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-imp268-'));
    const profile = path.join(home, '.config/google-chrome/Default');
    fs.mkdirSync(profile, { recursive: true });
    writeBookmarks(profile, good);
    const ctx = makeCtx(path.join(home, 'feve.db'));
    const imp = new Importer(ctx, { homeDir: home, platform: 'linux' });
    const detected = await imp.detect();
    expect(detected).toHaveLength(1);
    expect(detected[0].name).toContain('Google Chrome (Default)');
    const s1 = await imp.run(detected[0].id, { passwords: false, bookmarks: true, history: false });
    expect(s1.bookmarks).toBe(2);
    expect(s1.skipped).toBeGreaterThanOrEqual(2);
    expect(ctx.bookmarks.findByUrl('https://github.com')?.folder).toBe('Bookmarks Bar');
    expect(ctx.bookmarks.findByUrl('https://developer.mozilla.org')?.folder).toBe('Dev');
    const s2 = await imp.run(detected[0].id, { passwords: false, bookmarks: true, history: false });
    expect(s2.bookmarks).toBe(0);
  });

  it('corrupt Bookmarks JSON -> error, no crash, zero imports; restart persists prior imports', async () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-imp268b-'));
    const profile = path.join(home, '.config/google-chrome/Default');
    fs.mkdirSync(profile, { recursive: true });
    writeBookmarks(profile, good);
    const dbFile = path.join(home, 'feve.db');
    const ctx1 = makeCtx(dbFile);
    const imp1 = new Importer(ctx1, { homeDir: home, platform: 'linux' });
    const det = await imp1.detect();
    expect((await imp1.run(det[0].id, { passwords: false, bookmarks: true, history: false })).bookmarks).toBe(2);
    writeBookmarks(profile, '{"roots": CORRUPT');
    const ctx2 = makeCtx(dbFile); // restart: fresh instance, same DB
    const imp2 = new Importer(ctx2, { homeDir: home, platform: 'linux' });
    const det2 = await imp2.detect();
    const s = await imp2.run(det2[0].id, { passwords: false, bookmarks: true, history: false });
    expect(s.bookmarks).toBe(0);
    expect(s.errors.some((e) => /parse bookmarks/.test(e))).toBe(true);
    expect(ctx2.bookmarks.findByUrl('https://github.com')).toBeTruthy(); // survived corrupt import
  });

  it('unknown id, passwords flag, missing files -> graceful summary', async () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-imp268c-'));
    const profile = path.join(home, '.config/google-chrome/Default');
    fs.mkdirSync(profile, { recursive: true });
    fs.writeFileSync(path.join(profile, 'History'), '');
    const ctx = makeCtx(path.join(home, 'feve.db'));
    const imp = new Importer(ctx, { homeDir: home, platform: 'linux' });
    expect((await imp.run('nope:x', { passwords: false, bookmarks: true, history: true })).errors[0]).toMatch(/Could not find/);
    const det = await imp.detect();
    const s = await imp.run(det[0].id, { passwords: true, bookmarks: true, history: true });
    expect(s.errors.some((e) => /Passwords cannot be imported/.test(e))).toBe(true);
    expect(s.errors.some((e) => /Bookmarks file not found/.test(e))).toBe(true);
    expect(s.errors.some((e) => /Failed to read history/.test(e))).toBe(true);
  });
});
