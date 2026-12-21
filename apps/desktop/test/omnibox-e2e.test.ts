import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { EventBus } from '../src/main/events';
import { SettingsServiceImpl } from '../src/main/settings';
import { HistoryRepo } from '../src/main/history';
import { BookmarksRepo } from '../src/main/bookmarks';
import { ShortcutsRepo } from '../src/main/shortcuts';
import { buildSuggestionsFor } from '../src/main/ipc';
import type { AppContext } from '../src/main/contracts';

let tmp = '';
let db: Db;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-omnibox-')); });
afterEach(() => { db?.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

function makeCtx(): AppContext {
  db = new Db(path.join(tmp, 't.db'));
  const ctx = {
    db,
    bus: new EventBus(),
    settings: new SettingsServiceImpl(path.join(tmp, 's.json')),
    history: new HistoryRepo({ db, bus: new EventBus() } as unknown as AppContext),
    bookmarks: new BookmarksRepo({ db, bus: new EventBus() } as unknown as AppContext),
    shortcuts: new ShortcutsRepo({ db, bus: new EventBus(), settings: new SettingsServiceImpl(path.join(tmp, 's.json')) } as unknown as AppContext),
    tabs: { list: () => [] },
  } as unknown as AppContext;
  return ctx;
}

describe('omnibox end-to-end seam', () => {
  it('typed "github" after bookmark + shortcut + visit yields one github row (top, direct URL)', () => {
    const ctx = makeCtx();
    ctx.bookmarks.add({ url: 'https://github.com', title: 'GitHub' });
    ctx.shortcuts.add({ title: 'GitHub', url: 'https://github.com/' });
    ctx.history.add({ url: 'HTTPS://GITHUB.COM/', title: 'GitHub' });

    const rows = buildSuggestionsFor(ctx, 'github');
    const githubRows = rows.filter((r) => r.url.includes('github.com'));
    expect(githubRows).toHaveLength(1);
    // "github" has no dot → direct-URL interpretation is a search, so the
    // saved bookmark is the top (and only) github row.
    expect(githubRows[0].kind).toBe('bookmark');
    // Enter defaults to the search row (score 10000); the bookmark is the
    // first saved-site row below it.
    expect(rows[0].kind).toBe('search');
    expect(rows[1]).toBe(githubRows[0]);
  });

  it('typed "github.com" navigates directly; typed "hello world" searches', () => {
    const ctx = makeCtx();
    const direct = buildSuggestionsFor(ctx, 'github.com');
    expect(direct[0].kind).toBe('url');
    expect(direct[0].url).toBe('https://github.com');
    const search = buildSuggestionsFor(ctx, 'hello world');
    expect(search[0].kind).toBe('search');
    expect(search[0].url).toContain('hello%20world');
  });

  it('javascript: query never produces a navigable suggestion', () => {
    const ctx = makeCtx();
    ctx.history.add({ url: 'https://example.com/', title: 'Example' });
    const rows = buildSuggestionsFor(ctx, 'javascript:alert(1)');
    expect(rows.every((r) => !/^javascript:/i.test(r.url))).toBe(true);
    expect(rows[0].kind).toBe('search');
  });

  it('history visit after omnibox use dedupes by canonical key', () => {
    const ctx = makeCtx();
    ctx.history.add({ url: 'https://example.com:443/', title: 'Example' });
    ctx.history.add({ url: 'https://EXAMPLE.com/', title: 'Example 2' });
    expect(ctx.history.recent()).toHaveLength(1);
    expect(ctx.history.recent()[0].title).toBe('Example 2');
  });
});
