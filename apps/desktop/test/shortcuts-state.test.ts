import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { ShortcutsRepo } from '../src/main/shortcuts';
import type { AppContext } from '../src/main/contracts';

const dirs: string[] = [];
let db: Db | undefined;

function openCtx(dir: string) {
  db = new Db(path.join(dir, 'test.db'));
  return { db } as unknown as AppContext;
}

afterEach(() => {
  db?.close();
  db = undefined;
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

describe('shortcuts seed-once state sequence', () => {
  it('first boot seeds defaults; restart does not duplicate', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sc-'));
    dirs.push(dir);
    const first = new ShortcutsRepo(openCtx(dir));
    const count = first.list().length;
    expect(count).toBeGreaterThan(0);
    db!.close();
    expect(new ShortcutsRepo(openCtx(dir)).list()).toHaveLength(count);
  });

  it('deleting all tiles survives a restart (no reseed)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sc1-'));
    dirs.push(dir);
    const repo = new ShortcutsRepo(openCtx(dir));
    for (const tile of repo.list()) repo.remove(tile.id);
    expect(repo.list()).toEqual([]);
    db!.close();
    expect(new ShortcutsRepo(openCtx(dir)).list()).toEqual([]);
  });

  it('legacy rows without the seed flag are adopted, not duplicated', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sc2-'));
    dirs.push(dir);
    const ctx = openCtx(dir);
    db!.run(
      "INSERT INTO newtab_shortcuts (id, title, url, icon, icon_url, sort_order) VALUES ('legacy-1', 'Legacy', 'https://legacy.example/', NULL, NULL, 0)",
    );
    const repo = new ShortcutsRepo(ctx);
    expect(repo.list().map((t) => t.id)).toEqual(['legacy-1']);
    expect(db!.get<{ value: string }>("SELECT value FROM meta WHERE key = 'shortcuts_seeded'")?.value).toBe('1');
  });
});

describe('shortcuts add: validation and canonical dedupe', () => {
  it('non-http(s) URLs throw and leave the store unchanged', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sc3-'));
    dirs.push(dir);
    const repo = new ShortcutsRepo(openCtx(dir));
    const before = repo.list().length;
    for (const bad of ['javascript:alert(1)', 'file:///etc/passwd', 'feverdream://settings', '', 'not a url']) {
      expect(() => repo.add({ title: 'X', url: bad }), `url=${JSON.stringify(bad)}`).toThrow();
    }
    expect(repo.list()).toHaveLength(before);
  });

  it('case/default-port variants upsert to one tile; non-default port is distinct', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sc4-'));
    dirs.push(dir);
    const repo = new ShortcutsRepo(openCtx(dir));
    const a = repo.add({ title: 'A', url: 'https://EXAMPLE.COM:443/page' });
    const b = repo.add({ title: 'B', url: 'https://example.com/page' });
    expect(b.id).toBe(a.id);
    expect(b.title).toBe('B');
    expect(repo.list().filter((t) => t.url === 'https://example.com/page')).toHaveLength(1);
    repo.add({ title: 'Port80', url: 'https://example.com:80/page' });
    expect(repo.list().filter((t) => t.url.includes('example.com'))).toHaveLength(2);
  });
});
