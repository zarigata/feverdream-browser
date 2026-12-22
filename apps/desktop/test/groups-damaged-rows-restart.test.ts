import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { GroupsRepo } from '../src/main/groups';

// Expected values come from create()'s own rules: trimmed name ≤40 chars or 'Group',
// #rrggbb colour or '#ff5d8f'; collapsed keeps the existing truthy read.
let tmp = '';
let db: Db | null = null;
afterEach(() => { db?.close(); db = null; fs.rmSync(tmp, { recursive: true, force: true }); });

function boot(file: string): GroupsRepo {
  db?.close();
  db = new Db(file);
  return new GroupsRepo({ db } as never);
}

describe('tab groups across restart with damaged rows (variation 85)', () => {
  it('valid groups survive a restart unchanged; damaged rows are normalised on read and on update', () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-grp85-'));
    const file = path.join(tmp, 't.db');
    let repo = boot(file);
    const work = repo.create('  Work  ', '#00ff00');
    repo.update(work.id, { collapsed: true });
    const blank = repo.create('', 'red');

    repo = boot(file);
    expect(repo.list()).toEqual([
      { id: work.id, name: 'Work', color: '#00ff00', collapsed: true },
      { id: blank.id, name: 'Group', color: '#ff5d8f', collapsed: false },
    ]);

    db!.run("INSERT INTO tab_groups (id, name, color, collapsed) VALUES ('d1', '', 'javascript:x', 'yes'), ('d2', ?, '#12345', 7), ('d3', ' ok ', 123, -1)", 'x'.repeat(500));
    db!.run("INSERT INTO tab_groups (id, name, color, collapsed) VALUES ('d4', X'00ff', '#ABCDEF', 1)");
    repo = boot(file);
    const damaged = repo.list().slice(2);
    expect(damaged).toEqual([
      { id: 'd1', name: 'Group', color: '#ff5d8f', collapsed: true },
      { id: 'd2', name: 'x'.repeat(40), color: '#ff5d8f', collapsed: true },
      { id: 'd3', name: 'ok', color: '#ff5d8f', collapsed: true },
      { id: 'd4', name: 'Group', color: '#ABCDEF', collapsed: true },
    ]);
    for (const g of repo.list()) expect(typeof g.name).toBe('string');

    repo.update('d4', { collapsed: false });
    repo = boot(file);
    expect(repo.get('d4')).toEqual({ id: 'd4', name: 'Group', color: '#ABCDEF', collapsed: false });
    expect(db!.get<{ name: unknown }>("SELECT name FROM tab_groups WHERE id = 'd4'")!.name).toBe('Group');
  });
});
