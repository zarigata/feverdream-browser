import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { GroupsRepo } from '../src/main/groups';

function makeRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-groups-'));
  const db = new Db(path.join(dir, 't.db'));
  db.run('CREATE TABLE IF NOT EXISTS tab_groups (id TEXT PRIMARY KEY, name TEXT, color TEXT, collapsed INTEGER)');
  return new GroupsRepo({ db } as unknown as ConstructorParameters<typeof GroupsRepo>[0]);
}

describe('GroupsRepo seeded permutation equivalence', () => {
  it('create order is rowid order; updates commute', () => {
    const repo = makeRepo();
    const a = repo.create('Alpha', '#ff5d8f');
    const b = repo.create('Beta', '#12ab34');
    const c = repo.create('Gamma', '#abcdef');
    expect(repo.list().map((g) => g.id)).toEqual([a.id, b.id, c.id]);
    // Commuting updates in opposite orders converge.
    repo.update(a.id, { name: 'A2' });
    repo.update(b.id, { collapsed: true });
    const first = repo.list();
    const repo2 = makeRepo();
    const a2 = repo2.create('Alpha', '#ff5d8f');
    const b2 = repo2.create('Beta', '#12ab34');
    repo2.create('Gamma', '#abcdef');
    repo2.update(b2.id, { collapsed: true });
    repo2.update(a2.id, { name: 'A2' });
    // Only ids differ (randomUUID); names/colors/collapsed must match.
    const strip = (gs: ReturnType<typeof repo.list>) => gs.map(({ name, color, collapsed }) => ({ name, color, collapsed }));
    expect(strip(repo2.list())).toEqual(strip(first));
  });

  it('invalid colors fall back on create; invalid patch colors keep current', () => {
    const repo = makeRepo();
    expect(repo.create('X', 'red').color).toBe('#ff5d8f');
    expect(repo.create('Y', '#FF5D8F').color).toBe('#FF5D8F'); // case preserved
    const g = repo.create('Z', '#00ff00');
    expect(repo.update(g.id, { color: '#12345' })!.color).toBe('#00ff00'); // 5 hex digits rejected
    expect(repo.update(g.id, { color: '#12ab345' })!.color).toBe('#00ff00'); // 7 hex digits rejected
    expect(repo.update('missing', { name: 'Nope' })).toBeNull();
  });

  it('name truncation at 40 and blank fallback', () => {
    const repo = makeRepo();
    expect(repo.create('x'.repeat(45), '#000000').name).toBe('x'.repeat(40));
    expect(repo.create('   ', '#000000').name).toBe('Group');
    expect(repo.update(repo.list()[0].id, { name: 'y'.repeat(50) })!.name).toBe('y'.repeat(40));
  });

  it('remove is idempotent; get returns null after removal', () => {
    const repo = makeRepo();
    const g = repo.create('Temp', '#111111');
    repo.remove(g.id);
    repo.remove(g.id);
    expect(repo.get(g.id)).toBeNull();
    expect(repo.list()).toHaveLength(0);
  });
});
