import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { SidebarService } from '../src/main/sidebar';

let db: Db;
const setup = () => {
  db = new Db(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-side252-')), 't.db'));
  db.run('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)');
  db.run(`CREATE TABLE IF NOT EXISTS sidebar_apps (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, url TEXT NOT NULL, icon TEXT,
    partition TEXT, enabled INTEGER, sort_order INTEGER, notifications INTEGER, pinned INTEGER)`);
};
const mk = () => new SidebarService({ db, bus: { emit: () => {} } } as any);
const clear = (svc: SidebarService) => { for (const a of svc.list()) void svc.remove(a.id); };

beforeEach(setup);
afterEach(() => db.close());

describe('SidebarService permutation seed 252', () => {
  it('forward vs reverse add: same name set; orders are insertion order', () => {
    const svc = mk();
    clear(svc);
    const forward = ['Alpha', 'Beta', 'Gamma'].map((n) => svc.add({ name: n, url: `https://${n.toLowerCase()}.example/` }));
    expect(forward.map((a) => a.order)).toEqual([0, 1, 2]);
    teardownReinit();
    const svc2 = mk();
    clear(svc2);
    const reverse = ['Gamma', 'Beta', 'Alpha'].map((n) => svc2.add({ name: n, url: `https://${n.toLowerCase()}.example/` }));
    expect(reverse.map((a) => a.order)).toEqual([0, 1, 2]);
    expect(svc2.list().map((a) => a.name)).toEqual(['Gamma', 'Beta', 'Alpha']);
  });

  it('reorder permutation vs direct reorder converge to same list', () => {
    const svc = mk();
    clear(svc);
    const ids = ['A', 'B', 'C'].map((n) => svc.add({ name: n, url: `https://${n.toLowerCase()}.example/` }).id);
    svc.reorder([ids[2], ids[0], ids[1]]);
    expect(svc.list().map((a) => a.id)).toEqual([ids[2], ids[0], ids[1]]);
    expect(svc.list().map((a) => a.order)).toEqual([0, 1, 2]);
  });

  it('partial / duplicate / foreign reorder is rejected (no-op)', () => {
    const svc = mk();
    clear(svc);
    const ids = ['A', 'B'].map((n) => svc.add({ name: n, url: `https://${n.toLowerCase()}.example/` }).id);
    const before = svc.list().map((a) => a.id);
    svc.reorder([ids[0]]);
    expect(svc.list().map((a) => a.id)).toEqual(before);
    svc.reorder([ids[0], ids[0]]);
    expect(svc.list().map((a) => a.id)).toEqual(before);
    svc.reorder([ids[0], 'foreign']);
    expect(svc.list().map((a) => a.id)).toEqual(before);
  });

  it('slug uniqueness: same name twice gets -2 suffix; partition follows id', () => {
    const svc = mk();
    clear(svc);
    const a = svc.add({ name: 'My App!', url: 'https://x.example/' });
    const b = svc.add({ name: 'my app', url: 'https://y.example/' });
    expect(a.id).toBe('my-app');
    expect(b.id).toBe('my-app-2');
    expect(b.partition).toBe('persist:sidebar:my-app-2');
  });
});

function teardownReinit() { db.close(); setup(); }
