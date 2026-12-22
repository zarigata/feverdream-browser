import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { GroupsRepo } from '../src/main/groups';
import type { AppContext } from '../src/main/contracts';

const dirs: string[] = [];
const dbs: Db[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_700_000_000_000);
});

afterEach(() => {
  vi.useRealTimers();
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

function openRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-grp-'));
  dirs.push(dir);
  const p = path.join(dir, 'test.db');
  const db = new Db(p);
  dbs.push(db);
  return { db, repo: new GroupsRepo({ db } as unknown as AppContext), p };
}

describe('GroupsRepo.create boundaries', () => {
  it('name truncation at 39 / 40 / 41 chars', () => {
    const { repo } = openRepo();
    expect(repo.create('a'.repeat(39), '#ff5d8f').name.length).toBe(39);
    expect(repo.create('b'.repeat(40), '#ff5d8f').name.length).toBe(40);
    expect(repo.create('c'.repeat(41), '#ff5d8f').name.length).toBe(40);
    expect(repo.create('c'.repeat(41), '#ff5d8f').name).toBe('c'.repeat(40));
  });

  it('empty / whitespace / non-string name falls back to "Group"', () => {
    const { repo } = openRepo();
    expect(repo.create('', '#ff5d8f').name).toBe('Group');
    expect(repo.create('   ', '#ff5d8f').name).toBe('Group');
    expect(repo.create(null as unknown as string, '#ff5d8f').name).toBe('Group');
  });

  it('color: exactly 6 hex digits accepted; 5, 7, 3, non-hex fall back', () => {
    const { repo } = openRepo();
    expect(repo.create('a', '#FF5D8F').color).toBe('#FF5D8F');
    expect(repo.create('b', '#123456').color).toBe('#123456');
    expect(repo.create('c', '#12345').color).toBe('#ff5d8f');
    expect(repo.create('d', '#1234567').color).toBe('#ff5d8f');
    expect(repo.create('e', '#abc').color).toBe('#ff5d8f');
    expect(repo.create('f', '#gggggg').color).toBe('#ff5d8f');
    expect(repo.create('g', 'red').color).toBe('#ff5d8f');
    expect(repo.create('h', '  #00ff00  ').color).toBe('#00ff00');
  });

  it('created groups are collapsed=false and list in insertion order', () => {
    const { repo } = openRepo();
    const a = repo.create('a', '#111111');
    const b = repo.create('b', '#222222');
    expect(a.collapsed).toBe(false);
    expect(repo.list().map((g) => g.id)).toEqual([a.id, b.id]);
  });
});

describe('GroupsRepo.update boundaries', () => {
  it('invalid color patch keeps current color; valid patch applies', () => {
    const { repo } = openRepo();
    const g = repo.create('orig', '#111111');
    expect(repo.update(g.id, { color: '#12345' })?.color).toBe('#111111');
    expect(repo.update(g.id, { color: '#222222' })?.color).toBe('#222222');
    expect(repo.update(g.id, { color: '  #333333 ' })?.color).toBe('#333333');
  });

  it('name patch: whitespace keeps current; 41 chars truncates to 40', () => {
    const { repo } = openRepo();
    const g = repo.create('orig', '#111111');
    expect(repo.update(g.id, { name: '   ' })?.name).toBe('orig');
    expect(repo.update(g.id, { name: 'x'.repeat(41) })?.name).toBe('x'.repeat(40));
  });

  it('collapsed coerces truthy/falsy; undefined keeps current', () => {
    const { repo } = openRepo();
    const g = repo.create('orig', '#111111');
    expect(repo.update(g.id, { collapsed: true })?.collapsed).toBe(true);
    expect(repo.update(g.id, { collapsed: false })?.collapsed).toBe(false);
    expect(repo.update(g.id, { collapsed: 1 as unknown as boolean })?.collapsed).toBe(true);
    expect(repo.update(g.id, {})?.collapsed).toBe(true);
  });

  it('unknown id returns null and writes nothing', () => {
    const { repo } = openRepo();
    repo.create('orig', '#111111');
    expect(repo.update('missing', { name: 'nope' })).toBeNull();
    expect(repo.get('missing')).toBeNull();
    expect(repo.list()).toHaveLength(1);
  });
});

describe('GroupsRepo persistence', () => {
  it('update persists across Db restart; remove persists', () => {
    const { repo, db, p } = openRepo();
    const g = repo.create('keep', '#111111');
    const drop = repo.create('drop', '#222222');
    repo.update(g.id, { collapsed: true, color: '#abcdef' });
    db.close();
    const db2 = new Db(p);
    dbs.push(db2);
    const repo2 = new GroupsRepo({ db: db2 } as unknown as AppContext);
    expect(repo2.get(g.id)).toMatchObject({ name: 'keep', color: '#abcdef', collapsed: true });
    repo2.remove(drop.id);
    expect(repo2.list().map((x) => x.id)).toEqual([g.id]);
    expect(() => repo2.remove('missing')).not.toThrow();
  });
});
