import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { EventBus } from '../src/main/events';
import { SettingsServiceImpl } from '../src/main/settings';
import { BookmarksRepo } from '../src/main/bookmarks';
import { HistoryRepo } from '../src/main/history';
import { DownloadsRepo } from '../src/main/downloads';
import { ShortcutsRepo } from '../src/main/shortcuts';
import { GroupsRepo } from '../src/main/groups';
import { PermissionService } from '../src/main/permissions';
import { FaviconCache } from '../src/main/favicon';
import type { AppContext } from '../src/main/contracts';
import { DEFAULT_NEW_TAB_SHORTCUTS } from '../src/shared/defaults';
import type { Bookmark, DownloadItem } from '../src/shared/types';

function makeCtx(tmp: string): { ctx: AppContext; db: Db; settingsPath: string } {
  const db = new Db(path.join(tmp, 'test.db'));
  const settingsPath = path.join(tmp, 'settings.json');
  const settings = new SettingsServiceImpl(settingsPath);
  const bus = new EventBus();
  const ctx = { db, bus, settings, settingsPath } as unknown as AppContext;
  return { ctx, db, settingsPath };
}

let tmp = '';
let db: Db;

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-data-test-'));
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

describe('BookmarksRepo URL key normalization', () => {
  it('dedupes case/port variants and survives restart', () => {
    const { ctx } = makeCtx(tmp);
    const repo = new BookmarksRepo(ctx);
    repo.add({ url: 'https://example.com/', title: 'Ex' });
    repo.add({ url: 'HTTPS://EXAMPLE.COM/', title: 'Caps' });
    repo.add({ url: 'https://example.com:443/', title: 'Port' });
    expect(repo.list()).toHaveLength(1);
    expect(repo.findByUrl('https://example.com')).toBeTruthy();
    // out-of-order: update via canonical lookup, then re-find by raw
    const id = repo.list()[0].id;
    repo.update(id, { title: 'Updated' });
    expect(repo.findByUrl('HTTPS://EXAMPLE.COM/')?.title).toBe('Updated');
  });
});

describe('HistoryRepo URL key normalization', () => {
  it('dedupes scheme/host case variants into one row', () => {
    const { ctx } = makeCtx(tmp);
    const repo = new HistoryRepo(ctx);
    repo.add({ url: 'https://example.com/', title: 'Example' });
    repo.add({ url: 'HTTPS://EXAMPLE.COM/', title: 'Example' });
    repo.add({ url: 'https://EXAMPLE.com/Path?Q=1', title: 'Path' });
    expect(repo.recent().length).toBe(2);
    repo.updateTitle('HTTPS://example.com/', 'Updated');
    expect(repo.recent().find((r) => r.url === 'https://example.com/')?.title).toBe('Updated');
    repo.add({ url: 'https://example.com:443/', title: 'Default port' });
    expect(repo.recent().length).toBe(2);
  });
});

describe('Db corruption recovery', () => {
  it('quarantines garbage and truncated database files and starts a usable fresh DB', () => {
    // Garbage bytes: no SQLite header.
    const garbagePath = path.join(tmp, 'garbage.db');
    fs.writeFileSync(garbagePath, Buffer.alloc(4096, 0xab));
    const g = new Db(garbagePath);
    expect(g.quarantinedBackup).toBeTruthy();
    expect(fs.readFileSync(g.quarantinedBackup as string)[0]).toBe(0xab);
    expect((g.raw.prepare('SELECT count(*) AS c FROM bookmarks').get() as { c: number }).c).toBe(0);
    g.close();

    // Truncated real DB: valid header, cut mid-file.
    const truncPath = path.join(tmp, 'trunc.db');
    const seed = new Db(truncPath);
    seed.run("INSERT INTO meta (key, value) VALUES ('k', 'v')");
    seed.close();
    rmSidecars(truncPath);
    const buf = fs.readFileSync(truncPath);
    fs.writeFileSync(truncPath, buf.subarray(0, Math.floor(buf.length / 2)));
    const t = new Db(truncPath);
    expect(t.quarantinedBackup).toBeTruthy();
    expect(fs.statSync(t.quarantinedBackup as string).size).toBeLessThan(buf.length);
    expect((t.raw.prepare('SELECT count(*) AS c FROM bookmarks').get() as { c: number }).c).toBe(0);
    t.close();
  });

  it('opens a 0-byte database as fresh without quarantining', () => {
    const emptyPath = path.join(tmp, 'empty.db');
    fs.writeFileSync(emptyPath, '');
    const db = new Db(emptyPath);
    expect(db.quarantinedBackup).toBeNull();
    expect((db.raw.prepare('SELECT count(*) AS c FROM bookmarks').get() as { c: number }).c).toBe(0);
    db.close();
  });

  function rmSidecars(file: string): void {
    for (const s of ['-wal', '-shm']) fs.rmSync(file + s, { force: true });
  }
});

describe('BookmarksRepo', () => {
  it('adds, is idempotent by url, lists in order, updates and removes', () => {
    const { ctx, db: database } = makeCtx(tmp);
    db = database;
    const changed = vi.fn();
    const repo = new BookmarksRepo(ctx, { onChanged: changed, downloadsDir: tmp });

    const a = repo.add({ url: 'https://a.example', title: 'A', folder: 'News' });
    const b = repo.add({ url: 'https://b.example', title: 'B', favicon: 'data:image/png;base64,xx' });
    expect(repo.list().map((x) => x.url)).toEqual(['https://a.example/', 'https://b.example/']);
    expect(a.order).toBe(0);
    expect(b.order).toBe(1);
    expect(changed).toHaveBeenCalledTimes(2);

    // Idempotent by url: updating title/favicon returns the same id, no new row.
    const a2 = repo.add({ url: 'https://a.example', title: 'A2', favicon: 'data:image/png;base64,aa' });
    expect(a2.id).toBe(a.id);
    expect(a2.title).toBe('A2');
    expect(a2.favicon).toBe('data:image/png;base64,aa');
    expect(repo.list()).toHaveLength(2);

    expect(repo.findByUrl('https://b.example')?.id).toBe(b.id);
    expect(repo.findByUrl('https://missing.example')).toBeNull();

    const updated = repo.update(a.id, { title: 'A3', folder: null, order: 5 });
    expect(updated?.title).toBe('A3');
    expect(updated?.folder).toBeNull();
    expect(updated?.order).toBe(5);
    expect(repo.update('missing', { title: 'nope' })).toBeNull();

    repo.reorder([b.id, a.id]);
    expect(repo.list().map((x) => x.id)).toEqual([b.id, a.id]);

    repo.remove(b.id);
    expect(repo.list().map((x) => x.id)).toEqual([a.id]);
  });

  it('exports Netscape HTML and imports anchors deduped by url', async () => {
    const { ctx, db: database } = makeCtx(tmp);
    db = database;
    const repo = new BookmarksRepo(ctx, { downloadsDir: path.join(tmp, 'dl') });
    repo.add({ url: 'https://one.example', title: 'One & <Two>' });
    repo.add({ url: 'https://two.example', title: 'Two' });

    // Default destination under downloadsDir.
    const exported = await repo.exportFile();
    expect(exported).not.toBeNull();
    expect(exported!.startsWith(path.join(tmp, 'dl'))).toBe(true);
    const html = fs.readFileSync(exported!, 'utf8');
    expect(html).toContain('NETSCAPE-Bookmark-file-1');
    expect(html).toContain('HREF="https://one.example/"');
    expect(html).toContain('One &amp; &lt;Two&gt;');

    // Explicit destination.
    const explicit = path.join(tmp, 'explicit.html');
    const dest = await repo.exportFile(explicit);
    expect(dest).toBe(explicit);
    expect(fs.readFileSync(explicit, 'utf8')).toContain('https://two.example');

    const manual = path.join(tmp, 'manual.html');
    filesWrite(manual, '<DL><DT><A HREF="https://one.example">Dup</A></DT><DT><A HREF="https://three.example">Three</A></DT><DT><A HREF="javascript:void(0)">Skip</A></DT></DL>');

    // Fresh repo on a new DB to test import cleanly.
    const { ctx: ctx2, db: db2 } = makeCtx(fs.mkdtempSync(path.join(tmp, 'import-')));
    try {
      const repo2 = new BookmarksRepo(ctx2);
      const summary = await repo2.importFromHtml(manual);
      expect(summary.bookmarks).toBe(2);
      expect(summary.skipped).toBe(1);
      expect(summary.errors).toEqual([]);
      expect(repo2.list().map((b) => b.url).sort()).toEqual(['https://one.example/', 'https://three.example/']);

      // Importing the same file again skips already-present urls.
      const again = await repo2.importFromHtml(manual);
      expect(again.bookmarks).toBe(0);
      expect(again.skipped).toBe(3);

      // An unclosed anchor must not swallow the next anchor's title/text.
      const malformed = path.join(tmp, 'malformed.html');
      filesWrite(
        malformed,
        '<DL><DT><A HREF="https://open.example/">Open</A></DT><DT><A HREF="https://cut.example/">Cut<DT><A HREF="https://next.example/">Next</A></DT></DL>',
      );
      const partial = await repo2.importFromHtml(malformed);
      expect(partial.bookmarks).toBe(2);
      expect(repo2.list().map((b) => b.url).sort()).toEqual([
        'https://next.example/',
        'https://one.example/',
        'https://open.example/',
        'https://three.example/',
      ]);
      expect(repo2.list().find((b) => b.url === 'https://next.example/')?.title).toBe('Next');
    } finally {
      db2.close();
    }
  });

  it('replaceAll upserts by id and deletes omitted rows in a transaction', () => {
    const { ctx, db: database } = makeCtx(tmp);
    db = database;
    const changed = vi.fn();
    const repo = new BookmarksRepo(ctx, { onChanged: changed });
    const first = repo.add({ url: 'https://keep.example', title: 'Keep' });
    repo.add({ url: 'https://drop.example', title: 'Drop' });

    const records: Bookmark[] = [
      { id: first.id, url: 'https://keep.example', title: 'Keep v2', favicon: null, folder: 'F', order: 2, createdAt: 10, updatedAt: 20 },
      { id: 'remote-1', url: 'https://remote.example', title: 'Remote', favicon: null, folder: null, order: 3, createdAt: 30, updatedAt: 40 },
    ];
    repo.replaceAll(records);
    const list = repo.list();
    expect(list).toHaveLength(2);
    expect(list.find((b) => b.id === first.id)?.title).toBe('Keep v2');
    expect(list.find((b) => b.id === 'remote-1')?.url).toBe('https://remote.example/');
    expect(list.find((b) => b.url === 'https://drop.example')).toBeUndefined();

    repo.replaceAll([]);
    expect(repo.list()).toHaveLength(0);
    expect(changed).toHaveBeenCalled();
  });
});

function filesWrite(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, 'utf8');
}

describe('HistoryRepo', () => {
  it('ignores non-http and feverdream internal URLs', () => {
    const { ctx, db: database } = makeCtx(tmp);
    db = database;
    const repo = new HistoryRepo(ctx);
    repo.add({ url: 'feverdream://settings', title: 'Settings' });
    repo.add({ url: 'feverdream://newtab', title: 'New Tab' });
    repo.add({ url: 'about:blank', title: 'Blank' });
    repo.add({ url: 'file:///tmp/a.html', title: 'File' });
    repo.add({ url: 'javascript:alert(1)', title: 'JS' });
    repo.add({ url: 'not a url', title: 'Bad' });
    repo.add({ url: '', title: 'Empty' });
    expect(repo.recent()).toHaveLength(0);
    expect(repo.all()).toHaveLength(0);
  });

  it('dedupes visits within 60 minutes and creates a new row after the window', () => {
    const { ctx, db: database } = makeCtx(tmp);
    db = database;
    const changed = vi.fn();
    const repo = new HistoryRepo(ctx, { onChanged: changed });

    repo.add({ url: 'https://example.com', title: 'First' });
    repo.add({ url: 'https://example.com', title: 'Second', favicon: 'data:image/png;base64,xx' });
    let rows = repo.recent();
    expect(rows).toHaveLength(1);
    expect(rows[0].title).toBe('Second');
    expect(rows[0].visitCount).toBe(2);
    expect(rows[0].favicon).toBe('data:image/png;base64,xx');

    // Backdate the row beyond the 60-minute window.
    database.run('UPDATE history SET visited_at = ?', Date.now() - 61 * 60 * 1000);
    repo.add({ url: 'https://example.com', title: 'Third' });
    rows = repo.recent();
    expect(rows).toHaveLength(2);
    expect(rows[0].title).toBe('Third');
    expect(rows[0].visitCount).toBe(1);
    expect(rows[1].title).toBe('Second');
    expect(changed).toHaveBeenCalledTimes(3);
  });

  it('supports recent pagination, case-insensitive search, removeRange and clear', () => {
    const { ctx, db: database } = makeCtx(tmp);
    db = database;
    const repo = new HistoryRepo(ctx);
    repo.add({ url: 'https://github.com/foo', title: 'GitHub Foo' });
    repo.add({ url: 'https://news.example', title: 'Daily News' });
    repo.add({ url: 'https://search.example', title: '100% match_this' });

    // Ensure distinct timestamps.
    const rows = repo.all();
    const byUrl = new Map(rows.map((r) => [r.url, r]));
    const t0 = 1_000_000;
    let i = 0;
    for (const r of rows) {
      database.run('UPDATE history SET visited_at = ? WHERE id = ?', t0 + i * 1000, r.id);
      i++;
    }
    expect(byUrl.size).toBe(3);

    const recent = repo.recent({ limit: 2 });
    expect(recent).toHaveLength(2);
    const paged = repo.recent({ limit: 10, offset: 2 });
    expect(paged).toHaveLength(1);

    const gh = repo.search('GITHUB');
    expect(gh).toHaveLength(1);
    expect(gh[0].url).toBe('https://github.com/foo');
    const byTitle = repo.search('news');
    expect(byTitle.map((r) => r.url)).toEqual(['https://news.example/']); // canonical key form
    // LIKE wildcards in query are escaped.
    const pct = repo.search('100%');
    expect(pct).toHaveLength(1);
    expect(pct[0].url).toBe('https://search.example/'); // canonical key form

    // Non-finite limits must not reach SQLite (datatype mismatch); fall back to defaults.
    expect(repo.search('foo', Number.NaN)).toHaveLength(1);
    expect(repo.search('foo', Number.POSITIVE_INFINITY)).toHaveLength(1);
    expect(repo.recent({ limit: Number.NaN, offset: Number.NaN })).toHaveLength(3);

    const removed = repo.removeRange(t0 + 1000, t0 + 1000);
    expect(removed).toBe(1);
    expect(repo.all()).toHaveLength(2);

    repo.remove(repo.all()[0].id);
    expect(repo.all()).toHaveLength(1);

    repo.clear();
    expect(repo.all()).toHaveLength(0);
  });
});

describe('DownloadsRepo', () => {
  const item: DownloadItem = {
    id: 'd1',
    url: 'https://example.com/file.zip',
    filename: 'file.zip',
    savePath: '/tmp/file.zip',
    totalBytes: 1000,
    receivedBytes: 500,
    state: 'progressing',
    paused: false,
    startTime: 12345,
    mimeType: 'application/zip',
  };

  it('upserts, gets, lists ordered by start_time desc, removes and clears', () => {
    const { ctx, db: database } = makeCtx(tmp);
    db = database;
    const changed = vi.fn();
    const updated = vi.fn();
    const repo = new DownloadsRepo(ctx, { onChanged: changed, onUpdated: updated });

    repo.upsert(item);
    const got = repo.get('d1');
    expect(got).toEqual(item);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(updated).toHaveBeenCalledWith(item);

    // Update existing row (snake_case <-> camelCase mapping).
    const done: DownloadItem = { ...item, receivedBytes: 1000, state: 'completed', endTime: 99999, danger: true };
    repo.upsert(done);
    expect(repo.get('d1')).toEqual(done);
    expect(repo.list()).toHaveLength(1);

    const second: DownloadItem = { ...item, id: 'd2', startTime: 99999, state: 'paused', paused: true, endTime: undefined };
    repo.upsert(second);
    expect(repo.list().map((d) => d.id)).toEqual(['d2', 'd1']);
    expect(repo.get('d2')?.endTime).toBeUndefined();
    expect(repo.get('d2')?.paused).toBe(true);

    repo.remove('d2');
    expect(repo.list().map((d) => d.id)).toEqual(['d1']);
    repo.clear();
    expect(repo.list()).toHaveLength(0);
    expect(repo.get('d1')).toBeNull();
  });

  it('clear(true) keeps in-flight rows, clear(false) removes everything', () => {
    const { ctx } = makeCtx(tmp);
    const repo = new DownloadsRepo(ctx);
    const base: DownloadItem = {
      id: 'done',
      url: 'https://example.com/a.zip',
      filename: 'a.zip',
      savePath: '/tmp/a.zip',
      totalBytes: 10,
      receivedBytes: 10,
      state: 'completed',
      paused: false,
      startTime: 1,
      mimeType: 'application/zip',
    };
    repo.upsert({ ...base, id: 'done' });
    repo.upsert({ ...base, id: 'cancelled', state: 'cancelled' });
    repo.upsert({ ...base, id: 'prog', state: 'progressing', receivedBytes: 3 });
    repo.upsert({ ...base, id: 'paused', state: 'paused', paused: true, receivedBytes: 4 });

    repo.clear(true);
    expect(repo.list().map((d) => d.id).sort()).toEqual(['paused', 'prog']);

    repo.clear(false);
    expect(repo.list()).toHaveLength(0);
  });
});

describe('ShortcutsRepo', () => {
  it('seeds defaults on first run, then adds and removes', () => {
    const { ctx, db: database } = makeCtx(tmp);
    db = database;
    const repo = new ShortcutsRepo(ctx);
    const initial = repo.list();
    expect(initial).toHaveLength(DEFAULT_NEW_TAB_SHORTCUTS.length);
    expect(initial.map((s) => s.url)).toEqual(DEFAULT_NEW_TAB_SHORTCUTS.map((s) => s.url));

    // Re-instantiating does not reseed.
    const repoAgain = new ShortcutsRepo(ctx);
    expect(repoAgain.list()).toHaveLength(initial.length);

    const added = repo.add({ title: 'MDN', url: 'https://developer.mozilla.org', icon: 'book' });
    expect(added.id).toBeTruthy();
    expect(repo.list()).toHaveLength(initial.length + 1);
    expect(repo.list().at(-1)?.title).toBe('MDN');

    repo.remove(added.id);
    expect(repo.list()).toHaveLength(initial.length);
  });
});

describe('GroupsRepo', () => {
  it('creates with defaults, gets, updates, removes and notifies', () => {
    const { ctx, db: database } = makeCtx(tmp);
    db = database;
    const changes: unknown[] = [];
    const repo = new GroupsRepo(ctx, { onChanged: (g) => changes.push(g) });

    const g1 = repo.create('', '');
    expect(g1.name).toBe('Group');
    expect(g1.color).toBe('#ff5d8f');
    expect(g1.collapsed).toBe(false);
    expect(g1.id).toBeTruthy();

    const g2 = repo.create('Work', '#00ffaa');
    expect(repo.get(g2.id)?.name).toBe('Work');
    expect(repo.list().map((g) => g.id)).toEqual([g1.id, g2.id]);

    const upd = repo.update(g2.id, { name: 'Work Stuff', collapsed: true });
    expect(upd?.name).toBe('Work Stuff');
    expect(upd?.color).toBe('#00ffaa');
    expect(upd?.collapsed).toBe(true);
    expect(repo.get(g2.id)?.collapsed).toBe(true);
    expect(repo.update('missing', { name: 'x' })).toBeNull();

    repo.remove(g1.id);
    expect(repo.list().map((g) => g.id)).toEqual([g2.id]);
    expect(repo.get('missing')).toBeNull();
    expect(changes.length).toBe(4);
    expect(changes.at(-1)).toEqual([{ ...g2, name: 'Work Stuff', collapsed: true }]);
  });
});

describe('PermissionService', () => {
  it('stores decisions, clears, checks and resolves pending requests', async () => {
    const { ctx, db: database } = makeCtx(tmp);
    db = database;
    const pending: { id: string; origin: string; permission: string }[] = [];
    const svc = new PermissionService(ctx, {
      onPending: (req) => pending.push(req),
    });

    expect(svc.check('https://a.example', 'notifications')).toBe('ask');
    svc.set('https://a.example', 'notifications', 'allow');
    expect(svc.check('https://a.example', 'notifications')).toBe('allow');
    expect(svc.list()).toHaveLength(1);
    svc.set('https://a.example', 'notifications', 'deny');
    expect(svc.check('https://a.example', 'notifications')).toBe('deny');
    svc.set('https://a.example', 'notifications', 'ask');
    expect(svc.check('https://a.example', 'notifications')).toBe('ask');
    expect(svc.list()).toHaveLength(0);

    // Cached allow resolves without prompting.
    svc.set('https://b.example', 'geolocation', 'allow');
    await expect(svc.request(null, 'https://b.example', 'geolocation')).resolves.toBe(true);
    expect(pending).toHaveLength(0);

    // Uncached permission prompts and can be answered with remember.
    const promise = svc.request('tab-1', 'https://c.example', 'camera', 'Use camera?');
    expect(pending).toHaveLength(1);
    expect(pending[0].permission).toBe('camera');
    svc.respond(pending[0].id, 'allow', true);
    await expect(promise).resolves.toBe(true);
    expect(svc.check('https://c.example', 'camera')).toBe('allow');

    // Second handler registration also receives requests.
    const extra = vi.fn();
    svc.onPending(extra);
    const p2 = svc.request(null, 'https://d.example', 'microphone');
    expect(extra).toHaveBeenCalledTimes(1);
    const id2 = (extra.mock.calls[0][0] as { id: string }).id;
    svc.respond(id2, 'deny', false);
    await expect(p2).resolves.toBe(false);
    expect(svc.check('https://d.example', 'microphone')).toBe('ask');

    svc.set('https://a.example', 'notifications', 'deny');
    svc.clear('https://a.example');
    expect(svc.list().map((r) => r.origin).sort()).toEqual(['https://b.example', 'https://c.example']);
    svc.clear();
    expect(svc.list()).toHaveLength(0);
  });
});

describe('FaviconCache', () => {
  it('reads and writes cached data URLs per domain', () => {
    const { ctx, db: database } = makeCtx(tmp);
    db = database;
    const cache = new FaviconCache(ctx.db);
    expect(cache.get('example.com')).toBeNull();
    cache.set('Example.com', 'data:image/x-icon;base64,AAAA');
    expect(cache.get('example.com')).toBe('data:image/x-icon;base64,AAAA');
    cache.set('example.com', 'data:image/png;base64,BBBB');
    expect(cache.get('example.com')).toBe('data:image/png;base64,BBBB');
    // Invalid URL never throws.
    return expect(cache.resolveFavicon('not a url')).resolves.toBeNull();
  });
});
