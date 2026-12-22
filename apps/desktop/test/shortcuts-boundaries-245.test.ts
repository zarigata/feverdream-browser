import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { ShortcutsRepo } from '../src/main/shortcuts';
import { DEFAULT_NEW_TAB_SHORTCUTS } from '../src/shared/defaults';

let db: Db;
const mk = () => new ShortcutsRepo({ db } as any);
const setup = () => {
  db = new Db(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-short-245-')), 't.db'));
  db.run('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)');
  db.run(`CREATE TABLE IF NOT EXISTS newtab_shortcuts (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, url TEXT NOT NULL,
    icon TEXT, icon_url TEXT, sort_order INTEGER NOT NULL)`);
};

beforeEach(setup);
afterEach(() => db.close());

describe('ShortcutsRepo boundaries 245', () => {
  it('seeds defaults once; second instance does not duplicate', () => {
    expect(mk().list()).toHaveLength(DEFAULT_NEW_TAB_SHORTCUTS.length);
    expect(mk().list()).toHaveLength(DEFAULT_NEW_TAB_SHORTCUTS.length);
  });

  it('delete all then restart: stays empty (seed flag), no re-seed', () => {
    const repo = mk();
    for (const s of repo.list()) repo.remove(s.id);
    expect(mk().list()).toHaveLength(0);
    mk(); // another restart
    expect(mk().list()).toHaveLength(0);
  });

  it('add to empty table: sort_order 0, then 1 (MAX -1 +1)', () => {
    const repo = mk();
    for (const s of repo.list()) repo.remove(s.id);
    const a = repo.add({ title: 'A', url: 'https://a.example/' });
    const b = repo.add({ title: 'B', url: 'https://b.example/' });
    const rows = db.all<{ id: string; sort_order: number }>('SELECT id, sort_order FROM newtab_shortcuts ORDER BY sort_order ASC');
    expect(rows.map((r) => r.sort_order)).toEqual([0, 1]);
    expect(rows[0].id).toBe(a.id);
    expect(rows[1].id).toBe(b.id);
  });

  it('canonical dedupe: case/port variants update one tile, keep icon fallback', () => {
    const repo = mk();
    for (const s of repo.list()) repo.remove(s.id);
    const first = repo.add({ title: 'Orig', url: 'https://EXAMPLE.com:443/x', icon: 'icon-a' });
    const second = repo.add({ title: 'New', url: 'HTTPS://example.COM/x' });
    expect(second.id).toBe(first.id);
    expect(repo.list()).toHaveLength(1);
    expect(repo.list()[0].title).toBe('New');
    expect(repo.list()[0].icon).toBe('icon-a'); // icon fallback preserved
    expect(repo.list()[0].url).toBe('https://example.com/x');
  });

  it('legacy raw row deduped by re-canonicalization', () => {
    const repo = mk();
    for (const s of repo.list()) repo.remove(s.id);
    db.run("INSERT INTO newtab_shortcuts (id, title, url, icon, icon_url, sort_order) VALUES ('legacy', 'Old', 'HTTPS://LEGACY.EXAMPLE:443/x', NULL, NULL, 0)");
    const added = repo.add({ title: 'New', url: 'https://legacy.example/x' });
    expect(added.id).toBe('legacy');
    expect(repo.list()).toHaveLength(1);
  });

  it('invalid input rejected: ftp, data:, bare host, empty', () => {
    const repo = mk();
    for (const bad of ['ftp://x.example/', 'data:text/plain,hi', 'example.com', '', '   ']) {
      expect(() => repo.add({ title: 'X', url: bad })).toThrow('http(s)');
    }
  });

  it('MAX(sort_order) gap: next add is max+1, not count', () => {
    const repo = mk();
    for (const s of repo.list()) repo.remove(s.id);
    db.run("INSERT INTO newtab_shortcuts (id, title, url, icon, icon_url, sort_order) VALUES ('x', 'X', 'https://x.example/', NULL, NULL, 42)");
    repo.add({ title: 'Y', url: 'https://y.example/' });
    const row = db.get<{ sort_order: number }>('SELECT sort_order FROM newtab_shortcuts WHERE url = ?', 'https://y.example/');
    expect(row?.sort_order).toBe(43);
  });
});
