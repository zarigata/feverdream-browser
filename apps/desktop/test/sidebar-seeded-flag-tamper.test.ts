import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { SidebarService } from '../src/main/sidebar';
import type { AppContext } from '../src/main/contracts';
import { DEFAULT_SIDEBAR_APPS } from '../src/shared/defaults';

const dirs: string[] = [];
const dbs: Db[] = [];

afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

function open(pathStr?: string) {
  const p = pathStr ?? path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sb-tamper-')), 'test.db');
  if (!pathStr) dirs.push(path.dirname(p));
  const db = new Db(p);
  dbs.push(db);
  return { db, p, svc: new SidebarService({ db } as unknown as AppContext) };
}

describe('SidebarService seeded-flag tamper', () => {
  it('arbitrary non-empty flag value counts as seeded; restart adds no defaults', () => {
    const { db, p } = open();
    db.run("UPDATE meta SET value = 'yes-please' WHERE key = 'sidebar_seeded'");
    db.close();
    const second = open(p);
    expect(second.svc.list().length).toBe(DEFAULT_SIDEBAR_APPS.length);
    const ids = second.svc.list().map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('deleting the flag with rows present adopts them (no re-seed, no duplicate)', () => {
    const { db, p, svc } = open();
    svc.add({ name: 'Custom App', url: 'https://custom.example/' });
    db.run("DELETE FROM meta WHERE key = 'sidebar_seeded'");
    db.close();
    const second = open(p);
    const ids = second.svc.list().map((a) => a.id);
    expect(ids).toContain('custom-app');
    expect(new Set(ids).size).toBe(ids.length);
    // Adoption re-writes the flag so a third restart is also a no-op.
    expect(second.db.get<{ value: string }>("SELECT value FROM meta WHERE key = 'sidebar_seeded'")?.value).toBe('1');
    second.db.close();
    expect(open(p).svc.list().length).toBe(DEFAULT_SIDEBAR_APPS.length + 1);
  });

  it('deleting the flag on an empty table re-seeds defaults (safe path)', () => {
    const { db, p, svc } = open();
    for (const app of svc.list()) void svc.remove(app.id);
    expect(svc.list()).toHaveLength(0);
    db.run("DELETE FROM meta WHERE key = 'sidebar_seeded'");
    db.close();
    expect(open(p).svc.list().length).toBe(DEFAULT_SIDEBAR_APPS.length);
  });

  it('duplicate adds get -2, -3 slug suffixes with matching partitions', () => {
    const { svc } = open();
    const a = svc.add({ name: 'My App', url: 'https://a.example/' });
    const b = svc.add({ name: 'My App', url: 'https://b.example/' });
    const c = svc.add({ name: 'my-app!', url: 'https://c.example/' });
    expect([a.id, b.id, c.id]).toEqual(['my-app', 'my-app-2', 'my-app-3']);
    expect(b.partition).toBe('persist:sidebar:my-app-2');
    expect(c.partition).toBe('persist:sidebar:my-app-3');
    expect(svc.list().length).toBe(DEFAULT_SIDEBAR_APPS.length + 3);
  });

  it('add rejects non-http(s) URL and leaves state unchanged', () => {
    const { svc } = open();
    expect(() => svc.add({ name: 'Evil', url: 'javascript:alert(1)' })).toThrow();
    expect(svc.list().length).toBe(DEFAULT_SIDEBAR_APPS.length);
  });
});
