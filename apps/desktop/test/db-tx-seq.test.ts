import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';

function fixture(): Db {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-tx-')), 'test.db');
  return new Db(f);
}

describe('Db.tx sequence invariants', () => {
  it('commits all writes on success', () => {
    const db = fixture();
    db.tx(() => {
      db.run("INSERT INTO meta (key, value) VALUES ('a', '1')");
      db.run("INSERT INTO meta (key, value) VALUES ('b', '2')");
    });
    expect(db.all('SELECT key FROM meta ORDER BY key').map((r) => (r as { key: string }).key)).toEqual(['a', 'b']);
    db.close();
  });

  it('rolls back all writes on throw', () => {
    const db = fixture();
    expect(() =>
      db.tx(() => {
        db.run("INSERT INTO meta (key, value) VALUES ('a', '1')");
        throw new Error('boom');
      }),
    ).toThrow('boom');
    expect(db.all('SELECT * FROM meta')).toHaveLength(0);
    db.close();
  });

  it('nested tx fails safely and outer rollback leaves no partial writes', () => {
    const db = fixture();
    expect(() =>
      db.tx(() => {
        db.run("INSERT INTO meta (key, value) VALUES ('outer', '1')");
        db.tx(() => db.run("INSERT INTO meta (key, value) VALUES ('inner', '2')"));
      }),
    ).toThrow();
    expect(db.all('SELECT * FROM meta')).toHaveLength(0);
    // Connection still usable after failed nested tx.
    db.run("INSERT INTO meta (key, value) VALUES ('after', '3')");
    expect(db.get<{ value: string }>("SELECT value FROM meta WHERE key = 'after'")?.value).toBe('3');
    db.close();
  });
});
