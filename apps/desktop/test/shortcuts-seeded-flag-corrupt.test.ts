import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { ShortcutsRepo } from '../src/main/shortcuts';
import { DEFAULT_NEW_TAB_SHORTCUTS } from '../src/shared/defaults';
import type { AppContext } from '../src/main/contracts';

const dirs: string[] = [];
const dbs: Db[] = [];

afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

function openDb(dir: string) {
  const db = new Db(path.join(dir, 'test.db'));
  dbs.push(db);
  return db;
}
function restart(db: Db, dir: string) {
  db.close();
  dbs.splice(dbs.indexOf(db), 1);
  return openDb(dir);
}
function repo(db: Db) { return new ShortcutsRepo({ db } as unknown as AppContext); }

describe('ShortcutsRepo seeding flag: restart + corrupt flag', () => {
  it('fresh profile seeds defaults once; restart does not duplicate', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sc-'));
    dirs.push(dir);
    const db = openDb(dir);
    expect(repo(db).list()).toHaveLength(DEFAULT_NEW_TAB_SHORTCUTS.length);
    expect(repo(restart(db, dir)).list()).toHaveLength(DEFAULT_NEW_TAB_SHORTCUTS.length);
  });

  it('deleting every tile keeps the dial empty across restarts', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sc-'));
    dirs.push(dir);
    const db = openDb(dir);
    const r = repo(db);
    for (const s of r.list()) r.remove(s.id);
    expect(r.list()).toHaveLength(0);
    expect(repo(restart(db, dir)).list()).toHaveLength(0);
  });

  it('legacy profile (rows but no flag) is adopted, not re-seeded', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sc-'));
    dirs.push(dir);
    const db = openDb(dir);
    db.run("INSERT INTO newtab_shortcuts (id, title, url, icon, icon_url, sort_order) VALUES ('legacy-1', 'Legacy', 'https://legacy.example/', NULL, NULL, 0)");
    const r = repo(db);
    expect(r.list()).toHaveLength(1);
    expect(r.list()[0]!.id).toBe('legacy-1');
    expect(db.get<{ value: string }>("SELECT value FROM meta WHERE key = 'shortcuts_seeded'")?.value).toBe('1');
    expect(repo(restart(db, dir)).list()).toHaveLength(1);
  });

  it('flag present with zero rows stays empty (user cleared dial)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sc-'));
    dirs.push(dir);
    const db = openDb(dir);
    db.run("INSERT OR REPLACE INTO meta (key, value) VALUES ('shortcuts_seeded', '1')");
    expect(repo(db).list()).toHaveLength(0);
    expect(repo(restart(db, dir)).list()).toHaveLength(0);
  });

  it('garbage flag values still count as seeded (truthy row present)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sc-'));
    dirs.push(dir);
    const db = openDb(dir);
    db.run("INSERT OR REPLACE INTO meta (key, value) VALUES ('shortcuts_seeded', 'not-a-bool')");
    expect(repo(db).list()).toHaveLength(0);
  });

  it('canonical add of an existing legacy raw URL rewrites it in place', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sc-'));
    dirs.push(dir);
    const db = openDb(dir);
    db.run("INSERT OR REPLACE INTO meta (key, value) VALUES ('shortcuts_seeded', '1')");
    db.run("INSERT INTO newtab_shortcuts (id, title, url, icon, icon_url, sort_order) VALUES ('raw-1', 'Old', 'HTTPS://EXAMPLE.COM:443/', NULL, NULL, 0)");
    const r = repo(db);
    const added = r.add({ title: 'New', url: 'https://example.com/' });
    expect(added.id).toBe('raw-1');
    expect(added.url).toBe('https://example.com/');
    expect(r.list()).toHaveLength(1);
    expect(repo(restart(db, dir)).list()).toHaveLength(1);
  });

  it('non-http(s) URLs are rejected and write nothing', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sc-'));
    dirs.push(dir);
    const db = openDb(dir);
    const r = repo(db);
    const before = r.list().length;
    expect(() => r.add({ title: 'X', url: 'javascript:alert(1)' })).toThrow();
    expect(() => r.add({ title: 'X', url: '   ' })).toThrow();
    expect(r.list()).toHaveLength(before);
  });
});
