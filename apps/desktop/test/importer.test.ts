import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Db } from '../src/main/db';
import { EventBus } from '../src/main/events';
import { SettingsServiceImpl } from '../src/main/settings';
import { BookmarksRepo } from '../src/main/bookmarks';
import { HistoryRepo } from '../src/main/history';
import { Importer } from '../src/main/importer';
import type { AppContext } from '../src/main/contracts';
import type { ImportSummary } from '../src/shared/types';

let tmp = '';
let homeDir = '';
let db: Db;

function createFixture(home: string): { profileDir: string; profileId: string } {
  const profileDir = path.join(home, 'Library', 'Application Support', 'Google', 'Chrome', 'Default');
  fs.mkdirSync(profileDir, { recursive: true });

  const bookmarks = {
    checksum: 'ignored',
    roots: {
      bookmark_bar: {
        type: 'folder',
        name: 'Bookmarks bar',
        children: [
          { type: 'url', name: 'Example', url: 'https://example.com/' },
          {
            type: 'folder',
            name: 'Dev',
            children: [
              { type: 'url', name: 'GitHub', url: 'https://github.com/' },
              { type: 'url', name: 'Skip me', url: 'javascript:void(0)' },
            ],
          },
        ],
      },
      other: {
        type: 'folder',
        name: 'Other bookmarks',
        children: [{ type: 'url', name: 'News', url: 'https://news.example/' }],
      },
      synced: {
        type: 'folder',
        name: 'Mobile bookmarks',
        children: [{ type: 'url', name: 'Mobile', url: 'https://mobile.example/' }],
      },
    },
    version: 1,
  };
  fs.writeFileSync(path.join(profileDir, 'Bookmarks'), JSON.stringify(bookmarks), 'utf8');

  // Create a minimal Chrome History SQLite database.
  const historyDb = new DatabaseSync(path.join(profileDir, 'History'));
  historyDb.exec(`
    CREATE TABLE urls (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      url TEXT NOT NULL,
      title TEXT,
      visit_count INTEGER NOT NULL DEFAULT 1,
      last_visit_time INTEGER NOT NULL
    );
  `);
  // 2024-01-01T00:00:00Z in Chrome microseconds (since 1601-01-01).
  const chromeTs = (Date.UTC(2024, 0, 1) + 11644473600000) * 1000;
  const insert = historyDb.prepare('INSERT INTO urls (url, title, visit_count, last_visit_time) VALUES (?, ?, ?, ?)');
  insert.run('https://example.com/', 'Example Domain', 3, chromeTs);
  insert.run('https://docs.example.com/guide', 'Guide', 1, chromeTs - 1_000_000);
  insert.run('chrome://settings', 'Settings', 1, chromeTs - 2_000_000);
  historyDb.close();

  return { profileDir, profileId: `chrome:${profileDir}` };
}

function makeCtx(): AppContext {
  db = new Db(path.join(tmp, 'importer.db'));
  const settingsPath = path.join(tmp, 'settings.json');
  const settings = new SettingsServiceImpl(settingsPath);
  const bus = new EventBus();
  const ctx = { db, bus, settings, settingsPath } as unknown as AppContext;
  ctx.bookmarks = new BookmarksRepo(ctx);
  ctx.history = new HistoryRepo(ctx);
  return ctx;
}

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-importer-test-'));
  homeDir = path.join(tmp, 'home');
  fs.mkdirSync(homeDir, { recursive: true });
});

afterEach(() => {
  db?.close();
  db = undefined as unknown as Db;
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
});

describe('Importer', () => {
  it('detects Chrome profiles under the platform-specific home path', async () => {
    const { profileDir, profileId } = createFixture(homeDir);
    const ctx = makeCtx();
    const importer = new Importer(ctx, { homeDir, platform: 'darwin' });

    const detected = await importer.detect();
    expect(detected).toHaveLength(1);
    const entry = detected[0];
    expect(entry.id).toBe(profileId);
    expect(entry.name).toBe('Google Chrome (Default)');
    expect(entry.path).toBe(profileDir);
    expect(entry.profiles).toEqual([{ id: 'Default', name: 'Default' }]);
  });

  it('detects profiles without a Default when only Profile 1 exists, and ignores non-profile dirs', async () => {
    const root = path.join(homeDir, 'Library', 'Application Support', 'Google', 'Chrome');
    const profileDir = path.join(root, 'Profile 1');
    fs.mkdirSync(profileDir, { recursive: true });
    fs.writeFileSync(path.join(profileDir, 'Bookmarks'), JSON.stringify({ roots: {} }), 'utf8');
    // A directory without Bookmarks/History must not be detected.
    fs.mkdirSync(path.join(root, 'Crashpad'), { recursive: true });
    fs.mkdirSync(path.join(root, 'Default', 'Cache'), { recursive: true });

    const ctx = makeCtx();
    const importer = new Importer(ctx, { homeDir, platform: 'darwin' });
    const detected = await importer.detect();
    expect(detected.map((d) => d.id)).toEqual([`chrome:${profileDir}`]);
    expect(detected[0].name).toBe('Google Chrome (Profile 1)');
    expect(detected[0].profiles).toEqual([{ id: 'Profile 1', name: 'Profile 1' }]);
  });

  it('imports bookmarks and history and returns the password CSV hint', async () => {
    const { profileId } = createFixture(homeDir);
    const ctx = makeCtx();
    const importer = new Importer(ctx, { homeDir, platform: 'darwin' });

    const detected = await importer.detect();
    expect(detected).toHaveLength(1);

    const summary: ImportSummary = await importer.run(profileId, { passwords: true, bookmarks: true, history: true });

    // Bookmarks: 4 http(s) urls from all three roots; javascript: is skipped.
    expect(summary.bookmarks).toBe(4);
    expect(summary.skipped).toBeGreaterThanOrEqual(1);
    const bookmarks = ctx.bookmarks.list();
    const urls = bookmarks.map((b) => b.url).sort();
    expect(urls).toEqual([
      'https://example.com/',
      'https://github.com/',
      'https://mobile.example/',
      'https://news.example/',
    ]);
    expect(bookmarks.find((b) => b.url === 'https://github.com/')?.folder).toBe('Dev');
    expect(bookmarks.find((b) => b.url === 'https://github.com/')?.title).toBe('GitHub');

    // History: 2 http(s) urls; chrome:// is skipped.
    expect(summary.history).toBe(2);
    const history = ctx.history.all();
    expect(history.map((h) => h.url).sort()).toEqual(['https://docs.example.com/guide', 'https://example.com/']);

    // Passwords: none imported + CSV instruction in errors.
    expect(summary.passwords).toBe(0);
    expect(summary.errors.length).toBe(1);
    expect(summary.errors[0].toLowerCase()).toContain('csv');

    // Re-importing does not duplicate bookmarks.
    const second = await importer.run(profileId, { passwords: false, bookmarks: true, history: false });
    expect(second.bookmarks).toBe(0);
    expect(ctx.bookmarks.list()).toHaveLength(4);
  });

  it('caches the last detect() and reports an error for unknown browser ids', async () => {
    const { profileId } = createFixture(homeDir);
    const ctx = makeCtx();
    const importer = new Importer(ctx, { homeDir, platform: 'darwin' });

    // run() before detect() should detect on demand.
    const summary = await importer.run(profileId, { passwords: false, bookmarks: true, history: false });
    expect(summary.bookmarks).toBe(4);
    expect(ctx.bookmarks.list()).toHaveLength(4);

    const missing = await importer.run('chrome:/nonexistent', { passwords: false, bookmarks: true, history: false });
    expect(missing.bookmarks).toBe(0);
    expect(missing.errors.length).toBeGreaterThan(0);
  });

  it('handles malformed Bookmarks shapes without throwing and keeps existing data', async () => {
    const profileDir = path.join(homeDir, 'Library', 'Application Support', 'Google', 'Chrome', 'Default');
    fs.mkdirSync(profileDir, { recursive: true });
    const ctx = makeCtx();
    ctx.bookmarks.add({ url: 'https://keep.example/', title: 'Keep' });
    const importer = new Importer(ctx, { homeDir, platform: 'darwin' });
    const bookmarksFile = path.join(profileDir, 'Bookmarks');
    const profileId = `chrome:${profileDir}`;

    for (const [raw, pattern] of [
      ['null', /unexpected Bookmarks file format/],
      ['{"roots":"nope"}', /unexpected Bookmarks file format/],
      ['{"roots":{"bookmark_bar":{"children":{"a":1}}}}', /children must be an array/],
      ['{"roots":{"bookmark_bar":{"children":[null,7,"x",{"type":"folder","children":{"a":1}},{"type":"url","url":"https://good.example/","name":"Good"}]}}}', null],
    ] as const) {
      fs.writeFileSync(bookmarksFile, raw, 'utf8');
      const summary = await importer.run(profileId, { passwords: false, bookmarks: true, history: false });
      if (pattern) {
        expect(summary.bookmarks).toBe(0);
        expect(summary.errors.some((e) => pattern.test(e))).toBe(true);
      } else {
        expect(summary.bookmarks).toBe(1);
      }
      expect(ctx.bookmarks.findByUrl('https://keep.example/')?.title).toBe('Keep');
    }
    // Re-import must not duplicate the one valid entry.
    fs.writeFileSync(
      bookmarksFile,
      '{"roots":{"bookmark_bar":{"children":[{"type":"url","url":"https://good.example/","name":"Good"}]}}}',
      'utf8',
    );
    const again = await importer.run(profileId, { passwords: false, bookmarks: true, history: false });
    expect(again.bookmarks).toBe(0);
    expect(ctx.bookmarks.list()).toHaveLength(2);
  });

  it('re-importing history is idempotent and skips unparseable URLs', async () => {
    const { profileId, profileDir } = createFixture(homeDir);
    const historyDb = new DatabaseSync(path.join(profileDir, 'History'));
    historyDb.prepare('INSERT INTO urls (url, title, visit_count, last_visit_time) VALUES (?, ?, ?, ?)').run(
      'http://[invalid-host',
      'Invalid',
      1,
      (Date.UTC(2024, 0, 1) + 11644473600000) * 1000,
    );
    historyDb.close();
    const ctx = makeCtx();
    const importer = new Importer(ctx, { homeDir, platform: 'darwin' });

    const first = await importer.run(profileId, { passwords: false, bookmarks: false, history: true });
    expect(first.history).toBe(2);
    expect(first.skipped).toBe(2);
    expect(ctx.history.all()).toHaveLength(2);

    const second = await importer.run(profileId, { passwords: false, bookmarks: false, history: true });
    expect(second.history).toBe(0);
    expect(ctx.history.all()).toHaveLength(2);
  });
});
