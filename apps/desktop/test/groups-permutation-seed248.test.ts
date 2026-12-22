import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { GroupsRepo } from '../src/main/groups';

let db: Db;
const setup = () => {
  db = new Db(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-grp248-')), 't.db'));
  db.run('CREATE TABLE IF NOT EXISTS tab_groups (id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL, collapsed INTEGER NOT NULL DEFAULT 0)');
};
const mk = () => new GroupsRepo({ db } as any);

function lcg(seed: number) {
  let s = seed >>> 0;
  return (n: number) => { s = (s * 1103515245 + 12345) >>> 0; return s % n; };
}

const NAMES = ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta'];
const COLORS = ['#ff5d8f', '#00ff00', '#123abc', '#ABCDEF', '#000000', '#ffffff'];

beforeEach(setup);
afterEach(() => db.close());

describe('GroupsRepo permutation seed 248', () => {
  it('forward vs reversed creation: same name→color set, order mirrors input', () => {
    const rnd = lcg(248);
    const specs = Array.from({ length: 6 }, () => ({ name: NAMES[rnd(6)], color: COLORS[rnd(6)] }));
    // Forward
    const repo = mk();
    const forward = specs.map((s) => repo.create(s.name, s.color));
    const forwardMap = forward.map((g) => `${g.name}|${g.color}`).join('\n');
    // Reverse on fresh DB
    teardownReinit();
    const repo2 = mk();
    const reversed = [...specs].reverse().map((s) => repo2.create(s.name, s.color));
    const reverseMap = reversed.map((g) => `${g.name}|${g.color}`).join('\n');
    expect(reverseMap).toBe(forwardMap.split('\n').reverse().join('\n'));
    expect(repo2.list()).toHaveLength(6);
    expect(repo2.list()[0].name).toBe(specs[5].name);
  });

  it('create then update vs update-by-same-values: converged state equal', () => {
    const repo = mk();
    const g = repo.create('Orig', '#ff5d8f');
    repo.update(g.id, { name: 'Final', color: '#00ff00', collapsed: true });
    const a = repo.get(g.id);
    teardownReinit();
    const repo2 = mk();
    const g2 = repo2.create('Final', '#00ff00');
    repo2.update(g2.id, { collapsed: true });
    const b = repo2.get(g2.id);
    expect({ name: a?.name, color: a?.color, collapsed: a?.collapsed }).toEqual({ name: b?.name, color: b?.color, collapsed: b?.collapsed });
  });

  it('update invariants: invalid color keeps current, blank name keeps current, 41-char name truncates to 40', () => {
    const repo = mk();
    const g = repo.create('Keep', '#123abc');
    expect(repo.update(g.id, { color: 'red', name: '  ' })?.color).toBe('#123abc');
    expect(repo.update(g.id, { name: '  ' })?.name).toBe('Keep');
    expect(repo.update(g.id, { name: 'x'.repeat(41) })?.name).toHaveLength(40);
    expect(repo.update('nonexistent', { name: 'X' })).toBeNull();
  });
});

function teardownReinit() { db.close(); setup(); }
