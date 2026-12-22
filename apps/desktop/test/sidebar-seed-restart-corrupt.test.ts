import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { SidebarService, cleanSidebarUrl } from '../src/main/sidebar';
import type { AppContext } from '../src/main/contracts';
import { DEFAULT_SIDEBAR_APPS } from '../src/shared/defaults';

const dirs: string[] = [];
const dbs: Db[] = [];
const T0 = 1_700_000_000_000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});

afterEach(() => {
  vi.useRealTimers();
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

function openService() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sb-'));
  dirs.push(dir);
  const p = path.join(dir, 'test.db');
  const db = new Db(p);
  dbs.push(db);
  const svc = new SidebarService({ db } as unknown as AppContext);
  return { db, svc, p };
}

describe('cleanSidebarUrl', () => {
  it('strips userinfo/credentials and normalizes scheme case', () => {
    expect(cleanSidebarUrl('HTTPS://User:pass@Example.COM:443/a?x=1#h')).toBe('https://example.com/a?x=1#h');
    expect(cleanSidebarUrl('  http://ex.example/  ')).toBe('http://ex.example/');
  });
  it('rejects non-http(s), non-strings, and unparseable input', () => {
    expect(cleanSidebarUrl('file:///etc/passwd')).toBe('');
    expect(cleanSidebarUrl('feverdream://settings')).toBe('');
    expect(cleanSidebarUrl('https://')).toBe('');
    expect(cleanSidebarUrl(42)).toBe('');
    expect(cleanSidebarUrl(null)).toBe('');
    expect(cleanSidebarUrl('javascript:alert(1)')).toBe('');
  });
});

describe('SidebarService seeding across restarts', () => {
  it('seeds defaults once; restart does not duplicate', () => {
    const { svc, db, p } = openService();
    expect(svc.list().length).toBe(DEFAULT_SIDEBAR_APPS.length);
    db.close();
    const db2 = new Db(p);
    dbs.push(db2);
    expect(new SidebarService({ db: db2 } as unknown as AppContext).list().length)
      .toBe(DEFAULT_SIDEBAR_APPS.length);
  });

  it('deleting all apps survives restart (seed flag, not count-based)', async () => {
    const { svc, db, p } = openService();
    for (const app of svc.list()) await svc.remove(app.id);
    expect(svc.list()).toHaveLength(0);
    db.close();
    const db2 = new Db(p);
    dbs.push(db2);
    expect(new SidebarService({ db: db2 } as unknown as AppContext).list()).toHaveLength(0);
  });

  it('legacy rows without seed flag are adopted, not re-seeded', async () => {
    const { db, p } = openService();
    db.run("DELETE FROM meta WHERE key = 'sidebar_seeded'");
    db.close();
    const db2 = new Db(p);
    dbs.push(db2);
    const svc2 = new SidebarService({ db: db2 } as unknown as AppContext);
    expect(svc2.list().length).toBe(DEFAULT_SIDEBAR_APPS.length);
    expect(db2.get<{ value: string }>("SELECT value FROM meta WHERE key = 'sidebar_seeded'")?.value).toBe('1');
  });

  it('add on empty table gets order 0 (MAX -1 + 1) and unique slugs', async () => {
    const { svc, db } = openService();
    for (const app of svc.list()) await svc.remove(app.id);
    const a = svc.add({ name: 'News', url: 'https://news.example/' });
    const b = svc.add({ name: 'news', url: 'https://news2.example/' });
    expect(a.order).toBe(0);
    expect(a.id).toBe('news');
    expect(b.id).toBe('news-2');
    expect(b.order).toBe(1);
  });

  it('add rejects non-http(s) URL', () => {
    const { svc } = openService();
    expect(() => svc.add({ name: 'X', url: 'ftp://ex.example/' })).toThrow(/http\(s\) URL/);
  });
});

describe('SidebarService update / reorder boundaries', () => {
  it('update clamps order at -1, 0, +1 and floors fractions', () => {
    const { svc } = openService();
    const id = svc.list()[0]!.id;
    expect(svc.update(id, { order: -5 })?.order).toBe(0);
    expect(svc.update(id, { order: 0 })?.order).toBe(0);
    expect(svc.update(id, { order: 1.9 })?.order).toBe(1);
    expect(svc.update(id, { order: Number.NaN })?.order).toBe(1); // non-finite keeps current
    expect(svc.update('missing', { order: 3 })).toBeNull();
  });

  it('update with bad URL returns null and leaves row unchanged', () => {
    const { svc } = openService();
    const before = svc.list()[0]!;
    expect(svc.update(before.id, { url: 'file:///etc' })).toBeNull();
    expect(svc.list()[0]).toEqual(before);
  });

  it('reorder requires a full permutation; partial list is a no-op', () => {
    const { svc } = openService();
    const ids = svc.list().map((a) => a.id);
    const before = svc.list().map((a) => a.id);
    svc.reorder(ids.slice(0, ids.length - 1));
    expect(svc.list().map((a) => a.id)).toEqual(before);
    svc.reorder([...ids].reverse());
    expect(svc.list().map((a) => a.id)).toEqual([...ids].reverse());
    svc.reorder(ids);
    expect(svc.list().map((a) => a.id)).toEqual(ids);
  });
});
