import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { ShortcutsRepo } from '../src/main/shortcuts';
import { SidebarService } from '../src/main/sidebar';

function ctxFor(db: Db) {
  return { db, bus: { emit() {}, on() {} } } as unknown as ConstructorParameters<typeof ShortcutsRepo>[0];
}

describe('legacy seed adoption', () => {
  it('shortcuts: pre-existing row without flag is adopted, not duplicated', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-seedadopt-'));
    const db = new Db(path.join(dir, 't.db'));
    db.run("INSERT INTO newtab_shortcuts (id, title, url, icon, icon_url, sort_order) VALUES ('legacy', 'Legacy', 'https://legacy.example/', NULL, NULL, 0)");
    const repo = new ShortcutsRepo(ctxFor(db));
    expect(repo.list()).toHaveLength(1);
    expect(repo.list()[0].id).toBe('legacy');
    expect(db.get<{ value: string }>("SELECT value FROM meta WHERE key = 'shortcuts_seeded'")?.value).toBe('1');
    db.close();
  });
  it('sidebar: pre-existing row without flag is adopted, not duplicated', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-seedadopt2-'));
    const db = new Db(path.join(dir, 't.db'));
    db.run("INSERT INTO sidebar_apps (id, name, url, icon, partition, enabled, sort_order, notifications, pinned) VALUES ('legacy-app', 'Legacy', 'https://legacy.example/', NULL, 'persist:sidebar:legacy-app', 1, 0, 0, 0)");
    const svc = new SidebarService({ db, bus: { emit() {}, on() {} } } as unknown as ConstructorParameters<typeof SidebarService>[0]);
    expect(svc.list()).toHaveLength(1);
    expect(svc.list()[0].id).toBe('legacy-app');
    expect(db.get<{ value: string }>("SELECT value FROM meta WHERE key = 'sidebar_seeded'")?.value).toBe('1');
    db.close();
  });
  it('two equivalent sequences converge: fresh seed vs legacy adoption', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-seedadopt3-'));
    const db = new Db(path.join(dir, 't.db'));
    const a = new ShortcutsRepo(ctxFor(db));
    const countA = a.list().length;
    db.close();
    const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-seedadopt4-'));
    const db2 = new Db(path.join(dir2, 't.db'));
    db2.run("INSERT INTO newtab_shortcuts (id, title, url, icon, icon_url, sort_order) VALUES ('x', 'X', 'https://x.example/', NULL, NULL, 0)");
    const b = new ShortcutsRepo(ctxFor(db2));
    expect(b.list()).toHaveLength(1);
    expect(countA).toBeGreaterThan(0);
    db2.close();
  });
});
