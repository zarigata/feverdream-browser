import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { ShortcutsRepo } from '../src/main/shortcuts';

const ctx = (db: Db) => ({ db, bus: { emit() {}, on() {} } } as never);
const orders = (db: Db): number[] =>
  db.all<{ sort_order: number }>('SELECT sort_order FROM newtab_shortcuts ORDER BY sort_order ASC')
    .map((r) => r.sort_order);

function freshDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-so-'));
  return { dir, db: new Db(path.join(dir, 't.db')) };
}

describe('ShortcutsRepo sort_order boundary oracle', () => {
  it('seeded defaults have sort_order exactly 0..n-1, unique', () => {
    const { db } = freshDb();
    new ShortcutsRepo(ctx(db));
    const o = orders(db);
    expect(o).toHaveLength(Math.max(1, o.length));
    expect(o).toEqual(Array.from({ length: o.length }, (_, i) => i));
    db.close();
  });

  it('add after deleting middle rows uses MAX+1 (unique, gaps preserved)', () => {
    const { db } = freshDb();
    const repo = new ShortcutsRepo(ctx(db));
    db.run('DELETE FROM newtab_shortcuts'); // clear seeds
    const a = repo.add({ title: 'A', url: 'https://a.example/' });
    const b = repo.add({ title: 'B', url: 'https://b.example/' });
    const c = repo.add({ title: 'C', url: 'https://c.example/' });
    expect(orders(db)).toEqual([0, 1, 2]);
    repo.remove(b.id); // gap at 1
    expect(orders(db)).toEqual([0, 2]);
    const d = repo.add({ title: 'D', url: 'https://d.example/' });
    expect(orders(db)).toEqual([0, 2, 3]); // MAX+1, not renumbered to 1
    expect(repo.list().map((s) => s.id)).toEqual([a.id, c.id, d.id]);
    db.close();
  });

  it('delete-all then add: empty MAX is NULL → order 0 (the -1/+1 boundary)', () => {
    const { db } = freshDb();
    const repo = new ShortcutsRepo(ctx(db));
    db.run('DELETE FROM newtab_shortcuts');
    const a = repo.add({ title: 'A', url: 'https://a.example/' });
    repo.remove(a.id);
    expect(db.get<{ next: number | null }>('SELECT MAX(sort_order) AS next FROM newtab_shortcuts')?.next)
      .toBeNull();
    const b = repo.add({ title: 'B', url: 'https://b.example/' });
    expect(orders(db)).toEqual([0]);
    expect(repo.list()[0]!.id).toBe(b.id);
    db.close();
  });

  it('restart preserves sort_order and add continues from MAX+1', () => {
    const { dir, db } = freshDb();
    const p = path.join(dir, 't.db');
    const repo = new ShortcutsRepo(ctx(db));
    db.run('DELETE FROM newtab_shortcuts');
    repo.add({ title: 'A', url: 'https://a.example/' });
    repo.add({ title: 'B', url: 'https://b.example/' });
    db.close();
    const db2 = new Db(p);
    const repo2 = new ShortcutsRepo(ctx(db2));
    repo2.add({ title: 'C', url: 'https://c.example/' });
    expect(orders(db2)).toEqual([0, 1, 2]);
    db2.close();
  });
});
