import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { EventBus } from '../src/main/events';
import { SidebarService } from '../src/main/sidebar';
import { GroupsRepo } from '../src/main/groups';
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

describe('sidebar seed-once state sequence', () => {
  it('first boot seeds defaults; restart does not duplicate', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sb-'));
    dirs.push(dir);
    const first = new SidebarService(openCtx(dir));
    expect(first.list().length).toBeGreaterThan(0);
    const count = first.list().length;
    db!.close();
    const second = new SidebarService(openCtx(dir));
    expect(second.list()).toHaveLength(count);
  });

  it('deleting all apps survives a restart (no reseed)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sb1-'));
    dirs.push(dir);
    const svc = new SidebarService(openCtx(dir));
    for (const app of svc.list()) svc.remove(app.id);
    expect(svc.list()).toEqual([]);
    db!.close();
    const restarted = new SidebarService(openCtx(dir));
    expect(restarted.list()).toEqual([]);
  });

  it('legacy rows without the seed flag are adopted, not duplicated', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sb2-'));
    dirs.push(dir);
    const ctx = openCtx(dir);
    db!.run(
      `INSERT INTO sidebar_apps (id, name, url, icon, partition, enabled, sort_order, notifications, pinned)
       VALUES ('legacy-1', 'Legacy', 'https://legacy.example/', NULL, 'persist:sidebar:legacy-1', 1, 0, 0, 0)`,
    );
    const svc = new SidebarService(ctx);
    expect(svc.list().map((a) => a.id)).toEqual(['legacy-1']);
    expect(db!.get<{ value: string }>("SELECT value FROM meta WHERE key = 'sidebar_seeded'")?.value).toBe('1');
  });
});

describe('groups corrupt-row tolerance', () => {
  it('bad color / non-0/1 collapsed stored directly still list without crash', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-gr-'));
    dirs.push(dir);
    const ctx = openCtx(dir);
    db!.run(
      "INSERT INTO tab_groups (id, name, color, collapsed) VALUES ('g1', 'Work', 'not-a-color', 7)",
    );
    const repo = new GroupsRepo(ctx);
    const groups = repo.list();
    expect(groups).toHaveLength(1);
    expect(groups[0].name).toBe('Work');
    expect(groups[0].collapsed).toBe(true); // !!7
    // a damaged stored color reads back as the default; a bad patch keeps it
    expect(groups[0].color).toBe('#ff5d8f');
    expect(repo.update('g1', { color: 'still-bad' })?.color).toBe('#ff5d8f');
    expect(repo.update('g1', { color: '#00ff00' })?.color).toBe('#00ff00');
  });

  it('create sanitizes bad inputs and persists across restart', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-gr1-'));
    dirs.push(dir);
    const ctx = openCtx(dir);
    const repo = new GroupsRepo(ctx);
    const g = repo.create('  My Group  ', 'not-a-color');
    expect(g.name).toBe('My Group');
    expect(g.color).toBe('#ff5d8f');
    db!.close();
    expect(new GroupsRepo(openCtx(dir)).get(g.id)?.name).toBe('My Group');
  });
});
