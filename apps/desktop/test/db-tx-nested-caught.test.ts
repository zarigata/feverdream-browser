import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';

describe('Db.tx nested with caught inner exception', () => {
  it('outer commit still applies when inner tx error is caught', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dbtn-'));
    const db = new Db(path.join(dir, 't.db'));
    db.run('CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)');
    db.tx(() => {
      db.run('INSERT INTO t (v) VALUES (?)', 'outer');
      let caught = false;
      try {
        db.tx(() => db.run('INSERT INTO t (v) VALUES (?)', 'inner'));
      } catch { caught = true; }
      expect(caught).toBe(true);
      db.run('INSERT INTO t (v) VALUES (?)', 'after');
    });
    expect(db.all<{ v: string }>('SELECT v FROM t ORDER BY id').map((r) => r.v)).toEqual(['outer', 'after']);
    db.close();
  });
  it('uncaught inner tx error rolls back outer writes', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dbtn2-'));
    const db = new Db(path.join(dir, 't.db'));
    db.run('CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)');
    expect(() => db.tx(() => {
      db.run('INSERT INTO t (v) VALUES (?)', 'outer');
      db.tx(() => db.run('INSERT INTO t (v) VALUES (?)', 'inner'));
    })).toThrow();
    expect(db.all('SELECT * FROM t')).toHaveLength(0);
    db.close();
  });
});
