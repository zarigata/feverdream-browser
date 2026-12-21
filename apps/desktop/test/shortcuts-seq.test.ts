import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { ShortcutsRepo } from '../src/main/shortcuts';

function makeRepo(dbPath?: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-scseq-'));
  const db = new Db(dbPath ?? path.join(dir, 'test.db'));
  const repo = new ShortcutsRepo({ db, bus: { emit() {}, on() {} } } as unknown as ConstructorParameters<typeof ShortcutsRepo>[0]);
  return { db, repo, dir };
}

describe('ShortcutsRepo sequences', () => {
  it('restart after deleting all tiles stays empty (no re-seed)', () => {
    const { db, repo, dir } = makeRepo();
    for (const s of repo.list()) repo.remove(s.id);
    expect(repo.list()).toHaveLength(0);
    db.close();
    const { db: db2, repo: repo2 } = makeRepo(path.join(dir, 'test.db'));
    expect(repo2.list()).toHaveLength(0);
    db2.close();
  });
  it('add same URL in three forms yields one tile', () => {
    const { db, repo } = makeRepo();
    const a = repo.add({ title: 'A', url: 'HTTPS://EXAMPLE.COM:443/' });
    const b = repo.add({ title: 'B', url: 'https://example.com/' });
    const c = repo.add({ title: 'C', url: 'https://example.com' });
    expect([a.id, b.id, c.id].every((id) => id === a.id)).toBe(true);
    expect(repo.list().filter((s) => s.url === 'https://example.com/')).toHaveLength(1);
    db.close();
  });
  it('order stays monotonic after remove + add', () => {
    const { db, repo } = makeRepo();
    repo.remove(repo.list()[0].id);
    repo.add({ title: 'New', url: 'https://new.example/' });
    const rows = db.all<{ sort_order: number }>('SELECT sort_order FROM newtab_shortcuts ORDER BY sort_order');
    expect(rows.map((r) => r.sort_order)).toEqual([...new Set(rows.map((r) => r.sort_order))].sort((x, y) => x - y));
    db.close();
  });
});
