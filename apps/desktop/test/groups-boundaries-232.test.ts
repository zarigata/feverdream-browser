import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { GroupsRepo } from '../src/main/groups';

let db: Db;
const mk = () => new GroupsRepo({ db } as any);
beforeEach(() => {
  db = new Db(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-grp-')), 't.db'));
  db.run('CREATE TABLE IF NOT EXISTS tab_groups (id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL, collapsed INTEGER NOT NULL DEFAULT 0)');
});
afterEach(() => db.close());

describe('GroupsRepo boundaries', () => {
  it('name: 39/40/41 chars, empty/whitespace → Group, trim before truncate', () => {
    expect(mk().create('x'.repeat(39), '#112233').name).toBe('x'.repeat(39));
    expect(mk().create('y'.repeat(40), '#112233').name).toBe('y'.repeat(40));
    expect(mk().create('z'.repeat(41), '#112233').name).toBe('z'.repeat(40));
    expect(mk().create('   ', '#112233').name).toBe('Group');
    expect(mk().create('', '#112233').name).toBe('Group');
    expect(mk().create('  ' + 'w'.repeat(45) + '  ', '#112233').name).toBe('w'.repeat(40));
    expect(mk().create(123 as any, '#112233').name).toBe('Group');
  });

  it('color: #rrggbb case-insensitive kept; short/long/bad char → fallback #ff5d8f', () => {
    expect(mk().create('A', '#AABBCC').color).toBe('#AABBCC');
    expect(mk().create('B', '#123456').color).toBe('#123456');
    for (const bad of ['#12345', '#1234567', '#GGGGGG', 'red', '', ' #ff5d8f extra']) {
      expect(mk().create('X', bad).color, bad).toBe('#ff5d8f');
    }
  });

  it('update: invalid color keeps current; empty name keeps current; collapsed coercion', () => {
    const g = mk().create('Orig', '#00ff00');
    expect(mk().update(g.id, { color: 'not-a-color' })?.color).toBe('#00ff00');
    expect(mk().update(g.id, { name: '   ' })?.name).toBe('Orig');
    expect(mk().update(g.id, { name: 'n'.repeat(50) })?.name).toBe('n'.repeat(40));
    expect(mk().update(g.id, { collapsed: 1 as any })?.collapsed).toBe(true);
    expect(mk().update('nope', { name: 'X' })).toBeNull();
    expect(mk().get('nope')).toBeNull();
  });

  it('list order is rowid (insertion), not id sort; remove idempotent', () => {
    const a = mk().create('A', '#111111');
    const b = mk().create('B', '#222222');
    const c = mk().create('C', '#333333');
    expect(mk().list().map((g) => g.id)).toEqual([a.id, b.id, c.id]);
    mk().remove(b.id);
    mk().remove(b.id); // second remove: no throw
    expect(mk().list().map((g) => g.id)).toEqual([a.id, c.id]);
    mk().remove('missing'); // no throw
    expect(mk().list()).toHaveLength(2);
  });
});
