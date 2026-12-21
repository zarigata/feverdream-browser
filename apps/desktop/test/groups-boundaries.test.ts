import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { GroupsRepo } from '../src/main/groups';

function make() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-groups-'));
  const db = new Db(path.join(dir, 't.db'));
  return { db, repo: new GroupsRepo({ db, bus: { emit() {}, on() {} } } as never) };
}

describe('GroupsRepo name/color boundaries', () => {
  it('empty name falls back to "Group"; invalid color falls back to default', () => {
    const { db, repo } = make();
    const g = repo.create('   ', 'not-a-color');
    expect(g.name).toBe('Group');
    expect(g.color).toBe('#ff5d8f');
    db.close();
  });
  it('name truncated to 40 chars; color case preserved when valid', () => {
    const { db, repo } = make();
    const g = repo.create('x'.repeat(41), '#00FF88');
    expect(g.name).toHaveLength(40);
    expect(g.color).toBe('#00FF88');
    db.close();
  });
  it('short hex (#fff) and named colors rejected; update keeps current', () => {
    const { db, repo } = make();
    const g = repo.create('Work', '#123456');
    expect(repo.update(g.id, { color: '#fff' })!.color).toBe('#123456');
    expect(repo.update(g.id, { color: 'red' })!.color).toBe('#123456');
    expect(repo.update(g.id, { name: '  ' })!.name).toBe('Work');
    db.close();
  });
  it('update on missing id is a no-op', () => {
    const { db, repo } = make();
    expect(repo.update('missing', { name: 'X' })).toBeNull();
    db.close();
  });
});
