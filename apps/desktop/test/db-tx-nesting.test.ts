import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';

function freshDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dbnest-'));
  const db = new Db(path.join(dir, 'test.db'));
  db.run('CREATE TABLE IF NOT EXISTS probe (id INTEGER PRIMARY KEY, v TEXT)');
  return db;
}

describe('Db.tx nesting', () => {
  it('nested tx throws (no silent corruption) and outer writes roll back', () => {
    const db = freshDb();
    expect(() => {
      db.tx(() => {
        db.run("INSERT INTO probe (v) VALUES ('outer')");
        db.tx(() => db.run("INSERT INTO probe (v) VALUES ('inner')"));
      });
    }).toThrow();
    expect(db.all<{ n: number }>('SELECT COUNT(*) AS n FROM probe')[0].n).toBe(0);
    db.close();
  });
  it('outer throw rolls back everything; db remains usable', () => {
    const db = freshDb();
    expect(() => db.tx(() => { db.run("INSERT INTO probe (v) VALUES ('a')"); throw new Error('boom'); })).toThrow('boom');
    db.run("INSERT INTO probe (v) VALUES ('after')");
    expect(db.all<{ n: number }>('SELECT COUNT(*) AS n FROM probe')[0].n).toBe(1);
    db.close();
  });
});
