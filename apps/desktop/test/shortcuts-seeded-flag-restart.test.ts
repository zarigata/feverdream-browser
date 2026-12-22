import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { ShortcutsRepo } from '../src/main/shortcuts';
import type { AppContext } from '../src/main/contracts';
import { DEFAULT_NEW_TAB_SHORTCUTS } from '../src/shared/defaults';

const dirs: string[] = [];
const dbs: Db[] = [];

afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

function open(pathStr?: string) {
  const p = pathStr ?? path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sc-')), 'test.db');
  if (!pathStr) dirs.push(path.dirname(p));
  const db = new Db(p);
  dbs.push(db);
  return { db, p, repo: new ShortcutsRepo({ db } as unknown as AppContext) };
}

describe('ShortcutsRepo seeding across restarts (disposable fixture)', () => {
  it('seeds defaults once; restart does not duplicate', () => {
    const { db, p, repo } = open();
    expect(repo.list().length).toBe(DEFAULT_NEW_TAB_SHORTCUTS.length);
    db.close();
    expect(open(p).repo.list().length).toBe(DEFAULT_NEW_TAB_SHORTCUTS.length);
  });

  it('delete-all survives restart (seed flag, not table-empty check)', () => {
    const { db, p, repo } = open();
    for (const s of repo.list()) repo.remove(s.id);
    expect(repo.list()).toHaveLength(0);
    db.close();
    expect(open(p).repo.list()).toHaveLength(0);
  });

  it('tampered flag value counts as seeded; flag deletion with rows adopts them', () => {
    const { db, p, repo } = open();
    db.run("UPDATE meta SET value = 'weird' WHERE key = 'shortcuts_seeded'");
    db.close();
    expect(open(p).repo.list().length).toBe(DEFAULT_NEW_TAB_SHORTCUTS.length);

    const second = open(p);
    second.repo.add({ title: 'Custom', url: 'https://custom.example/' });
    second.db.run("DELETE FROM meta WHERE key = 'shortcuts_seeded'");
    second.db.close();
    const third = open(p);
    const urls = third.repo.list().map((s) => s.url);
    expect(new Set(urls).size).toBe(urls.length);
    expect(urls).toContain('https://custom.example/');
    expect(third.db.get<{ value: string }>("SELECT value FROM meta WHERE key = 'shortcuts_seeded'")?.value).toBe('1');
  });

  it('add dedupes canonical-key variants (case / default port / trailing slash)', () => {
    const { repo } = open();
    const first = repo.add({ title: 'One', url: 'HTTPS://EXAMPLE.com:443/' });
    const second = repo.add({ title: 'Two', url: 'https://example.com/' });
    expect(second.id).toBe(first.id);
    expect(repo.list().filter((s) => s.url === 'https://example.com/')).toHaveLength(1);
    expect(repo.list().find((s) => s.id === first.id)?.title).toBe('Two');
  });

  it('add rejects non-http(s) and unparseable URLs without state change', () => {
    const { repo } = open();
    expect(() => repo.add({ title: 'Evil', url: 'javascript:alert(1)' })).toThrow();
    expect(() => repo.add({ title: 'Bad', url: 'not a url' })).toThrow();
    expect(repo.list().length).toBe(DEFAULT_NEW_TAB_SHORTCUTS.length);
  });
});
