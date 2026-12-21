import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { EventBus } from '../src/main/events';
import { SettingsServiceImpl } from '../src/main/settings';
import { ShortcutsRepo } from '../src/main/shortcuts';
import type { AppContext } from '../src/main/contracts';

let tmp = '';
let db: Db;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sc-dedupe-')); });
afterEach(() => { db?.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

function makeRepo(): ShortcutsRepo {
  db = new Db(path.join(tmp, 't.db'));
  const ctx = { db, bus: new EventBus(), settings: new SettingsServiceImpl(path.join(tmp, 's.json')) } as unknown as AppContext;
  return new ShortcutsRepo(ctx);
}

describe('ShortcutsRepo dedupe', () => {
  it('adding the same URL via case/port variants returns the existing tile, not a duplicate', () => {
    const repo = makeRepo();
    const first = repo.add({ title: 'Example', url: 'https://example.com:443/' });
    const second = repo.add({ title: 'Example v2', url: 'HTTPS://EXAMPLE.COM/' });
    expect(second.id).toBe(first.id);
    expect(repo.list().filter((s) => s.url.includes('example.com'))).toHaveLength(1);
  });

  it('user-deleted-all stays empty across restart (seed once ever)', () => {
    const first = makeRepo();
    const seeded = first.list().length;
    expect(seeded).toBeGreaterThan(0);
    first.list().forEach((s) => first.remove(s.id));
    expect(first.list()).toHaveLength(0);
    db.close();
    const second = makeRepo(); // restart over same file
    expect(second.list()).toHaveLength(0);
  });

  it('legacy profile (rows, no seeded flag) adopts without UNIQUE error', () => {
    const first = makeRepo(); // seeds + flag
    // Simulate legacy state: rows present, flag absent.
    db.run("DELETE FROM meta WHERE key = 'shortcuts_seeded'");
    expect(() => makeRepo()).not.toThrow();
    expect(makeRepo().list().length).toBeGreaterThan(0);
  });

  it('non-http(s) URLs still throw', () => {
    const repo = makeRepo();
    expect(() => repo.add({ title: 'Bad', url: 'javascript:alert(1)' })).toThrow('Shortcut URL must use http(s)');
    expect(() => repo.add({ title: 'Bad', url: 'file:///etc/passwd' })).toThrow('Shortcut URL must use http(s)');
  });
});
