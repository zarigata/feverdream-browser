import { describe, expect, it } from 'vitest';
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

describe('omnibox history title-match seam', () => {
  it('query matching only the history title still yields a history row', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-omhist-'));
    const db = new Db(path.join(dir, 't.db'));
    const ctx = {
      db,
      bus: new EventBus(),
      settings: new SettingsServiceImpl(path.join(dir, 's.json')),
      history: new HistoryRepo({ db, bus: new EventBus() } as unknown as AppContext),
      bookmarks: new BookmarksRepo({ db, bus: new EventBus() } as unknown as AppContext),
      shortcuts: new ShortcutsRepo({ db, bus: new EventBus(), settings: new SettingsServiceImpl(path.join(dir, 's2.json')) } as unknown as AppContext),
      tabs: { list: () => [] },
    } as unknown as AppContext;
    ctx.history.add({ url: 'https://unrelated-host.example/path', title: 'Quixotic Zebra Blog' });
    const rows = buildSuggestionsFor(ctx, 'quixotic');
    const hit = rows.find((r) => r.url === 'https://unrelated-host.example/path');
    expect(hit).toBeDefined();
    expect(hit!.kind).toBe('history');
    db.close();
  });
});
