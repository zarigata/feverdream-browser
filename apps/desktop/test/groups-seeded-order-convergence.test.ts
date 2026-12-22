import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { GroupsRepo } from '../src/main/groups';
import type { AppContext } from '../src/main/contracts';
import type { TabGroup } from '../src/shared/types';

const dirs: string[] = [];
const dbs: Db[] = [];

afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

function openRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-grp-seq-'));
  dirs.push(dir);
  const db = new Db(path.join(dir, 'test.db'));
  dbs.push(db);
  return new GroupsRepo({ db } as unknown as AppContext);
}

type Op =
  | { kind: 'create'; key: string; name: string; color: string }
  | { kind: 'update'; key: string; name: string; color: string; collapsed: boolean }
  | { kind: 'remove'; key: string };

function seedOps(seed: number): { ops: Op[]; sacrificial: string } {
  let state = seed >>> 0;
  const next = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
  const colors = ['#ff5d8f', '#00ff88', '#123456', 'not-a-color', '#ABCDEF', ' #a1b2c3 ', ''];
  const ops: Op[] = [{ kind: 'create', key: '__sacrifice__', name: ' Sacrificial ', color: '#deadbe' }];
  for (let i = 0; i < 12; i++) {
    ops.push({
      kind: 'create',
      key: `g${i}`,
      name: i % 4 === 0 ? `  ${'Name'.repeat(20)}${i}  ` : `Group ${i}`,
      color: colors[Math.floor(next() * colors.length)]!,
    });
  }
  for (let i = 0; i < 12; i++) {
    ops.push({
      kind: 'update',
      key: `g${i}`,
      name: i % 3 === 0 ? '   ' : `Updated ${i}`,
      color: colors[Math.floor(next() * colors.length)]!,
      collapsed: next() > 0.5,
    });
  }
  ops.push({ kind: 'remove', key: '__sacrifice__' });
  return { ops, sacrificial: '__sacrifice__' };
}

/** Apply ops, tracking the id each create produced so updates/removes find it. */
function applyOps(repo: GroupsRepo, ops: Op[]) {
  const ids = new Map<string, string>();
  for (const op of ops) {
    if (op.kind === 'create') {
      ids.set(op.key, repo.create(op.name, op.color).id);
    } else if (op.kind === 'update') {
      const id = ids.get(op.key)!;
      repo.update(id, { name: op.name, color: op.color, collapsed: op.collapsed });
    } else {
      repo.remove(ids.get(op.key)!);
    }
  }
  return ids;
}

function project(groups: TabGroup[]) {
  return groups
    .map((g) => ({ name: g.name, color: g.color, collapsed: g.collapsed }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.color.localeCompare(b.color));
}

describe('GroupsRepo seeded order convergence', () => {
  it('forward and reversed op order converge to the same projected state', () => {
    const { ops } = seedOps(165);
    const forward = openRepo();
    const reversed = openRepo();
    const fIds = applyOps(forward, ops);
    // Reversed: creates must still precede their updates, so reverse only
    // within phases: updates+removes reversed, creates reversed too (they are
    // independent), but each update/remove still sees its create first.
    const creates = ops.filter((o) => o.kind === 'create');
    const rest = ops.filter((o) => o.kind !== 'create');
    const shuffled = [...creates].reverse().concat([...rest].reverse());
    applyOps(reversed, shuffled);

    expect(fIds.size).toBeGreaterThan(0);
    expect(project(forward.list())).toEqual(project(reversed.list()));
    expect(forward.list()).toHaveLength(12);
    expect(reversed.list()).toHaveLength(12);
    // Sacrificial group is gone on both.
    expect(forward.list().some((g) => g.name === 'Sacrificial')).toBe(false);
    expect(reversed.list().some((g) => g.name === 'Sacrificial')).toBe(false);
  });

  it('repeated update and repeated remove are idempotent', () => {
    const repo = openRepo();
    const g = repo.create('  Padded  ', 'bad-color');
    expect(g.name).toBe('Padded');
    expect(g.color).toBe('#ff5d8f');
    const once = repo.update(g.id, { name: 'Renamed', color: '#00FF88', collapsed: 1 as never });
    expect(once).toMatchObject({ name: 'Renamed', color: '#00FF88', collapsed: true });
    const twice = repo.update(g.id, { name: 'Renamed', color: '#00FF88', collapsed: 1 as never });
    expect(twice).toMatchObject({ name: 'Renamed', color: '#00FF88', collapsed: true });
    // Empty/whitespace name keeps current; invalid color keeps current.
    const kept = repo.update(g.id, { name: '   ', color: 'nope', collapsed: undefined });
    expect(kept).toMatchObject({ name: 'Renamed', color: '#00FF88', collapsed: true });
    repo.remove(g.id);
    repo.remove(g.id);
    repo.remove('does-not-exist');
    expect(repo.list()).toHaveLength(0);
    expect(repo.get(g.id)).toBeNull();
    expect(repo.update(g.id, { name: 'Ghost' })).toBeNull();
  });

  it('name is sliced to 40 chars and long names converge across orderings', () => {
    const a = openRepo();
    const b = openRepo();
    const long = 'x'.repeat(60);
    const ga = a.create(long, '#123456');
    const gb = b.create(long, '#123456');
    expect(ga.name).toBe('x'.repeat(40));
    expect(gb.name).toBe('x'.repeat(40));
    expect(a.list().map((g) => g.name)).toEqual(b.list().map((g) => g.name));
  });
});
