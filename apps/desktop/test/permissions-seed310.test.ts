import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { PermissionService } from '../src/main/permissions';

let db: Db;
let dir: string;
const mk = () => new PermissionService({ db } as any);
const setup = () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-perm310-'));
  db = new Db(path.join(dir, 't.db'));
  db.run('CREATE TABLE IF NOT EXISTS permissions (origin TEXT NOT NULL, permission TEXT NOT NULL, decision TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (origin, permission))');
};
beforeEach(setup);
afterEach(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });

describe('PermissionService seed310', () => {
  it('upsert: second set wins, single row, survives restart', () => {
    mk().set('https://a.example', 'camera', 'allow');
    mk().set('https://a.example', 'camera', 'deny');
    expect(mk().list()).toHaveLength(1);
    expect(mk().check('https://a.example', 'camera')).toBe('deny');
    // Restart: new Db handle on same file.
    db.close();
    db = new Db(path.join(dir, 't.db'));
    expect(mk().check('https://a.example', 'camera')).toBe('deny');
  });

  it('unknown origin/permission defaults to ask; empty strings round-trip', () => {
    expect(mk().check('https://never.example', 'camera')).toBe('ask');
    expect(mk().check('', '')).toBe('ask');
    mk().set('', '', 'deny');
    expect(mk().check('', '')).toBe('deny');
  });

  it('seed 310 permutation: order of sets does not change final map', () => {
    let state = 310;
    const next = () => { state = Math.imul(state, 1664525) + 1013904223 >>> 0; return state % 3; };
    const entries: [string, string, 'allow' | 'deny'][] = [
      ['https://a.example', 'camera', 'allow'], ['https://a.example', 'mic', 'deny'],
      ['https://b.example', 'camera', 'deny'], ['https://c.example', 'camera', 'allow'],
    ];
    const shuffled = [...entries].sort(() => (next() ? -1 : 1));
    for (const [o, p, d] of shuffled) mk().set(o, p, d);
    const got = Object.fromEntries(mk().list().map(r => [`${r.origin}|${r.permission}`, r.decision]));
    expect(got).toEqual(Object.fromEntries(entries.map(([o, p, d]) => [`${o}|${p}`, d])));
  });

  it('ask deletes only the targeted pair', () => {
    mk().set('https://a.example', 'camera', 'allow');
    mk().set('https://a.example', 'mic', 'deny');
    mk().set('https://a.example', 'camera', 'ask');
    expect(mk().check('https://a.example', 'camera')).toBe('ask');
    expect(mk().check('https://a.example', 'mic')).toBe('deny');
  });
});
