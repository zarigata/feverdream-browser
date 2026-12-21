import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { EventBus } from '../src/main/events';
import { SettingsServiceImpl } from '../src/main/settings';
import { GroupsRepo } from '../src/main/groups';
import type { AppContext } from '../src/main/contracts';

let tmp = '';
let db: Db;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-groups-')); });
afterEach(() => { db?.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

function makeRepo(): GroupsRepo {
  db = new Db(path.join(tmp, 't.db'));
  const ctx = { db, bus: new EventBus(), settings: new SettingsServiceImpl(path.join(tmp, 's.json')) } as unknown as AppContext;
  return new GroupsRepo(ctx);
}

describe('GroupsRepo boundaries', () => {
  it('invalid color falls back to accent; empty name defaults; long name capped', () => {
    const repo = makeRepo();
    expect(repo.create('  ', 'not-a-color').name).toBe('Group');
    expect(repo.create('X', 'not-a-color').color).toBe('#ff5d8f');
    expect(repo.create('A'.repeat(100), '#39D98A').name).toHaveLength(40);
    expect(repo.create('ok', '#39d98a').color).toBe('#39d98a');
  });

  it('update on unknown id returns null; invalid patch fields keep current values', () => {
    const repo = makeRepo();
    expect(repo.update('nope', { name: 'X' })).toBeNull();
    const g = repo.create('Orig', '#39d98a');
    const updated = repo.update(g.id, { name: '   ', color: 'red', collapsed: true });
    expect(updated?.name).toBe('Orig');
    expect(updated?.color).toBe('#39d98a');
    expect(updated?.collapsed).toBe(true);
  });

  it('update clamps name to 40 like create (39/40/41 boundary)', () => {
    const repo = makeRepo();
    const g = repo.create('A', '#ff5d8f');
    expect(repo.update(g.id, { name: 'y'.repeat(41) })?.name.length).toBe(40);
    expect(repo.update(g.id, { name: 'y'.repeat(40) })?.name.length).toBe(40);
    expect(repo.update(g.id, { name: 'y'.repeat(39) })?.name.length).toBe(39);
  });

  it('remove is idempotent and get returns null for unknown ids', () => {
    const repo = makeRepo();
    const g = repo.create('Temp', '#ff5d8f');
    expect(repo.get(g.id)?.name).toBe('Temp');
    repo.remove(g.id);
    repo.remove(g.id);
    expect(repo.get(g.id)).toBeNull();
    expect(repo.list()).toEqual([]);
  });
});
