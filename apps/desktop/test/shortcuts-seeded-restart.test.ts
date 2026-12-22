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

function open(dir: string, closeOld?: Db) {
  if (closeOld) {
    closeOld.close();
    dbs.splice(dbs.indexOf(closeOld), 1);
  }
  const db = new Db(path.join(dir, 'test.db'));
  dbs.push(db);
  return { db, repo: new ShortcutsRepo({ db } as unknown as AppContext) };
}

describe('ShortcutsRepo: seed-once, canonical dedupe, restart persistence', () => {
  it('seeds defaults once; restart does not duplicate them', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sc-'));
    dirs.push(dir);
    const first = open(dir);
    expect(first.repo.list()).toHaveLength(DEFAULT_NEW_TAB_SHORTCUTS.length);
    const { repo } = open(dir, first.db);
    expect(repo.list()).toHaveLength(DEFAULT_NEW_TAB_SHORTCUTS.length);
  });

  it('empty dial survives restart (seed-once, not seed-on-empty)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sc-'));
    dirs.push(dir);
    const first = open(dir);
    for (const tile of first.repo.list()) first.repo.remove(tile.id);
    expect(first.repo.list()).toHaveLength(0);
    const { repo } = open(dir, first.db);
    expect(repo.list()).toHaveLength(0);
  });

  it('case/default-port variants collapse to one tile, stored canonically', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sc-'));
    dirs.push(dir);
    const { repo } = open(dir);
    const a = repo.add({ title: 'One', url: 'HTTPS://EXAMPLE.COM:443/page' });
    const b = repo.add({ title: 'Two', url: 'https://example.com/page' });
    expect(b.id).toBe(a.id);
    expect(b.url).toBe('https://example.com/page');
    expect(repo.list().filter((t) => t.url === 'https://example.com/page')).toHaveLength(1);
  });

  it('non-http(s) URLs are rejected', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sc-'));
    dirs.push(dir);
    const { repo } = open(dir);
    expect(() => repo.add({ title: 'x', url: 'javascript:alert(1)' })).toThrow(/http\(s\)/);
    expect(() => repo.add({ title: 'x', url: 'feverdream://newtab' })).toThrow(/http\(s\)/);
  });

  it('legacy profile (rows, no seed flag) is adopted, not re-seeded', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sc-'));
    dirs.push(dir);
    const db = new Db(path.join(dir, 'test.db'));
    dbs.push(db);
    db.run(
      "INSERT INTO newtab_shortcuts (id, title, url, icon, icon_url, sort_order) VALUES ('legacy-1', 'Legacy', 'https://legacy.example/', NULL, NULL, 0)",
    );
    const repo = new ShortcutsRepo({ db } as unknown as AppContext);
    expect(repo.list()).toHaveLength(1);
    expect(repo.list()[0].id).toBe('legacy-1');
  });
});
