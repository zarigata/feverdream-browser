import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { ShortcutsRepo } from '../src/main/shortcuts';

const ctx = (db: Db) => ({ db, bus: { emit() {}, on() {} } } as never);

function freshDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-shr-'));
  return { dir, p: path.join(dir, 't.db') };
}

describe('ShortcutsRepo restart / legacy sequence', () => {
  it('seed once, delete all, restart stays empty', () => {
    const { p } = freshDb();
    const db1 = new Db(p);
    const repo1 = new ShortcutsRepo(ctx(db1));
    expect(repo1.list().length).toBeGreaterThan(0);
    db1.run('DELETE FROM newtab_shortcuts');
    db1.close();
    const db2 = new Db(p);
    expect(new ShortcutsRepo(ctx(db2)).list()).toHaveLength(0);
    db2.close();
  });

  it('legacy profile (rows but no seeded flag) adopts rows without reseeding', () => {
    const { p } = freshDb();
    const db1 = new Db(p);
    // Simulate a pre-flag profile: clear the flag and seed one legacy row.
    db1.run("DELETE FROM meta WHERE key = 'shortcuts_seeded'");
    db1.run('DELETE FROM newtab_shortcuts');
    db1.run(
      'INSERT INTO newtab_shortcuts (id, title, url, icon, icon_url, sort_order) VALUES (?, ?, ?, ?, ?, ?)',
      'legacy-1', 'Legacy', 'https://legacy.example/', null, null, 0,
    );
    db1.close();
    const db2 = new Db(p);
    const repo2 = new ShortcutsRepo(ctx(db2));
    expect(repo2.list().map((s) => s.id)).toEqual(['legacy-1']);
    expect(db2.get<{ value: string }>("SELECT value FROM meta WHERE key = 'shortcuts_seeded'")?.value).toBe('1');
    db2.close();
  });

  it('add on empty table takes order 0; gap after deletion is not filled', () => {
    const { p } = freshDb();
    const db1 = new Db(p);
    const repo1 = new ShortcutsRepo(ctx(db1));
    db1.run('DELETE FROM newtab_shortcuts');
    const a = repo1.add({ title: 'A', url: 'https://a.example/' });
    const b = repo1.add({ title: 'B', url: 'https://b.example/' });
    const c = repo1.add({ title: 'C', url: 'https://c.example/' });
    // list() omits sort_order by design; read it raw.
    const orders = () => db1.all<{ sort_order: number }>('SELECT sort_order FROM newtab_shortcuts ORDER BY sort_order ASC').map((r) => r.sort_order);
    expect(orders()).toEqual([0, 1, 2]);
    repo1.remove(b.id); // gap at 1
    repo1.add({ title: 'D', url: 'https://d.example/' });
    expect(repo1.list().map((s) => s.url)).toEqual(['https://a.example/', 'https://c.example/', 'https://d.example/']);
    expect(orders()).toEqual([0, 2, 3]); // MAX+1, gap preserved
    expect(a.id).toBeTruthy();
    expect(c.id).toBeTruthy();
    db1.close();
  });

  it('restart preserves sort_order and canonical-key upsert still dedupes', () => {
    const { p } = freshDb();
    const db1 = new Db(p);
    const repo1 = new ShortcutsRepo(ctx(db1));
    db1.run('DELETE FROM newtab_shortcuts');
    repo1.add({ title: 'A', url: 'https://a.example/' });
    const b = repo1.add({ title: 'B', url: 'https://b.example/' });
    repo1.remove(b.id);
    db1.close();
    const db2 = new Db(p);
    const repo2 = new ShortcutsRepo(ctx(db2));
    expect(repo2.list().map((s) => s.url)).toEqual(['https://a.example/']);
    const again = repo2.add({ title: 'A2', url: 'HTTPS://A.EXAMPLE:443/' });
    expect(again.id).toBe(repo2.list()[0]!.id);
    expect(repo2.list()).toHaveLength(1);
    expect(repo2.list()[0]!.title).toBe('A2');
    db2.close();
  });
});
