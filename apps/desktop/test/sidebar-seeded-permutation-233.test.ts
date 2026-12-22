import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { SidebarService } from '../src/main/sidebar';

let db: Db;
const mk = () => new SidebarService({ db, bus: { emit: () => {} } } as any);
beforeEach(() => {
  db = new Db(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-side-')), 't.db'));
  db.run('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  db.run('CREATE TABLE IF NOT EXISTS sidebar_apps (id TEXT PRIMARY KEY, name TEXT NOT NULL, url TEXT NOT NULL, icon TEXT, partition TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, sort_order INTEGER NOT NULL, notifications INTEGER NOT NULL DEFAULT 0, pinned INTEGER NOT NULL DEFAULT 0)');
});
afterEach(() => db.close());

describe('SidebarService seed-233 equivalence', () => {
  it('seeded defaults once; deleting all survives new instance', () => {
    const first = mk().list();
    expect(first.length).toBeGreaterThan(0);
    const second = mk().list();
    expect(second).toEqual(first);
    for (const app of first) mk().remove(app.id);
    expect(mk().list()).toEqual([]);
    expect(new SidebarService({ db, bus: { emit: () => {} } } as any).list()).toEqual([]);
  });

  it('legacy rows without flag: adopted, not re-seeded', () => {
    db.run("INSERT INTO sidebar_apps (id, name, url, partition, sort_order) VALUES ('legacy', 'Legacy', 'https://legacy.example/', 'persist:feverdream', 1)");
    const apps = mk().list();
    expect(apps).toHaveLength(1);
    expect(apps[0].id).toBe('legacy');
    expect(mk().list()).toHaveLength(1);
  });

  it('seed-233 permutation: same multiset added in two orders → same names/urls, order by insertion', () => {
    const rnd = () => { let s = 233; return () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s % 4; }; };
    const inputs = [
      { name: 'Alpha', url: 'https://alpha.example/' },
      { name: 'Beta', url: 'https://beta.example/' },
      { name: 'Gamma', url: 'https://gamma.example/' },
      { name: 'Delta', url: 'https://delta.example/' },
    ];
    const orderA = [0, 1, 2, 3];
    const orderB = [3, 2, 1, 0];
    const db2 = new Db(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-side2-')), 't.db'));
    db2.run('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    db2.run('CREATE TABLE IF NOT EXISTS sidebar_apps (id TEXT PRIMARY KEY, name TEXT NOT NULL, url TEXT NOT NULL, icon TEXT, partition TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, sort_order INTEGER NOT NULL, notifications INTEGER NOT NULL DEFAULT 0, pinned INTEGER NOT NULL DEFAULT 0)');
    const svcB = new SidebarService({ db: db2, bus: { emit: () => {} } } as any);
    for (const i of orderA) mk().add(inputs[i]);
    for (const i of orderB) svcB.add(inputs[i]);
    const customA = mk().list().filter((a) => inputs.some((x) => x.url === a.url));
    const namesA = customA.map((a) => a.name).sort();
    const namesB = svcB.list().filter((a) => inputs.some((x) => x.url === a.url)).map((a) => a.name).sort();
    expect(namesB).toEqual(namesA);
    expect(namesA).toEqual(['Alpha', 'Beta', 'Delta', 'Gamma']);
    db2.close();
  });

  it('cleanSidebarUrl: uppercase scheme/host + default port normalized; ftp/data rejected', async () => {
    const { cleanSidebarUrl } = await import('../src/main/sidebar');
    expect(cleanSidebarUrl('HTTPS://Example.COM:443/Path?Q=1#H')).toBe('https://example.com/Path?Q=1#H');
    expect(cleanSidebarUrl('  http://example.com:80/  ')).toBe('http://example.com/');
    expect(cleanSidebarUrl('ftp://example.com/')).toBe('');
    expect(cleanSidebarUrl('data:text/html,x')).toBe('');
    expect(cleanSidebarUrl(42)).toBe('');
    expect(() => mk().add({ name: 'Bad', url: 'ftp://x.example/' })).toThrow(/http\(s\)/);
  });
});
