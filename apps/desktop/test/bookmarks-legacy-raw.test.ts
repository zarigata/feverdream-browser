import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { BookmarksRepo } from '../src/main/bookmarks';

describe('BookmarksRepo legacy raw-form rows', () => {
  it('adding the canonical form of a raw-stored bookmark updates, not duplicates', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-bmraw-'));
    const db = new Db(path.join(dir, 'test.db'));
    const repo = new BookmarksRepo({ db, bus: { emit() {}, on() {} } } as unknown as ConstructorParameters<typeof BookmarksRepo>[0]);
    db.run('INSERT INTO bookmarks (id, url, title, favicon, folder, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', 'legacy', 'HTTPS://EXAMPLE.COM:443/', 'Legacy', null, null, 0, 1, 1);
    repo.add({ url: 'https://example.com/', title: 'Canonical' });
    const rows = db.all<{ id: string; title: string; url: string }>('SELECT id, title, url FROM bookmarks');
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe('legacy');
    expect(rows[0].title).toBe('Canonical');
    expect(rows[0].url).toBe('https://example.com/');
    db.close();
  });
});
