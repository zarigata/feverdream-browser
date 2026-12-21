import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { ShortcutsRepo } from '../src/main/shortcuts';

describe('ShortcutsRepo delete-all then restart', () => {
  it('deleting every shortcut persists empty across a Db restart', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-scr-'));
    const p = path.join(dir, 't.db');
    const db1 = new Db(p);
    const repo1 = new ShortcutsRepo({ db: db1, bus: { emit() {}, on() {} } } as never);
    db1.run('DELETE FROM newtab_shortcuts'); // clear seeded defaults
    const a = repo1.add({ title: 'A', url: 'https://a.example/' });
    const b = repo1.add({ title: 'B', url: 'https://b.example/' });
    const c = repo1.add({ title: 'C', url: 'https://c.example/' });
    expect(repo1.list()).toHaveLength(3);
    repo1.remove(a.id);
    repo1.remove(b.id);
    repo1.remove(c.id);
    repo1.remove('nonexistent');
    expect(repo1.list()).toHaveLength(0);
    db1.close();
    const db2 = new Db(p);
    const repo2 = new ShortcutsRepo({ db: db2, bus: { emit() {}, on() {} } } as never);
    expect(repo2.list()).toHaveLength(0);
    const d = repo2.add({ title: 'D', url: 'https://d.example/' });
    expect(repo2.list()).toEqual([{ id: d.id, title: 'D', url: 'https://d.example/', icon: null }]);
    db2.close();
  });
  it('duplicate canonical URL updates in place, not duplicates', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-scr2-'));
    const db = new Db(path.join(dir, 't.db'));
    const repo = new ShortcutsRepo({ db, bus: { emit() {}, on() {} } } as never);
    db.run('DELETE FROM newtab_shortcuts'); // clear seeded defaults
    repo.add({ title: 'First', url: 'HTTPS://EXAMPLE.COM:443/' });
    const second = repo.add({ title: 'Second', url: 'https://example.com/' });
    expect(repo.list()).toHaveLength(1);
    expect(repo.list()[0]!.title).toBe('Second');
    expect(second.url).toBe('https://example.com/');
    db.close();
  });
});
