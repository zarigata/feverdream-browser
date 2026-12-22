import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';

const dirs: string[] = [];
let db: Db | undefined;

function openDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-tx-'));
  dirs.push(dir);
  db = new Db(path.join(dir, 'test.db'));
  return db;
}

const count = (d: Db, table: string) =>
  d.get<{ c: number }>(`SELECT COUNT(*) AS c FROM ${table}`)!.c;

const insertHistory = (d: Db, url: string) =>
  d.run(
    'INSERT INTO history (id, url, title, favicon, visited_at, visit_count, transition) VALUES (?, ?, ?, NULL, ?, 1, ?)',
    `id-${url}`, url, 'T', 1000, 'link',
  );

afterEach(() => {
  db?.close();
  db = undefined;
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

describe('Db.tx atomicity (oracle = row counts)', () => {
  it('commit path persists all writes and returns the fn result', () => {
    const d = openDb();
    const result = d.tx(() => {
      insertHistory(d, 'https://a.example/');
      insertHistory(d, 'https://b.example/');
      return 'ok';
    });
    expect(result).toBe('ok');
    expect(count(d, 'history')).toBe(2);
  });

  it('throw after writes rolls back every write and rethrows', () => {
    const d = openDb();
    insertHistory(d, 'https://pre.example/');
    expect(() =>
      d.tx(() => {
        insertHistory(d, 'https://x.example/');
        insertHistory(d, 'https://y.example/');
        throw new Error('boom');
      }),
    ).toThrow('boom');
    expect(count(d, 'history')).toBe(1); // only the pre-tx row
    expect(d.all('SELECT url FROM history')).toEqual([{ url: 'https://pre.example/' }]);
  });

  it('db stays usable after a rollback (no dangling transaction)', () => {
    const d = openDb();
    expect(() => d.tx(() => { insertHistory(d, 'https://x.example/'); throw new Error('boom'); })).toThrow();
    insertHistory(d, 'https://after.example/');
    expect(count(d, 'history')).toBe(1);
    expect(d.all('SELECT url FROM history')).toEqual([{ url: 'https://after.example/' }]);
  });

  it('tx on an empty write set commits cleanly', () => {
    const d = openDb();
    expect(() => d.tx(() => undefined)).not.toThrow();
    expect(count(d, 'history')).toBe(0);
  });

  it('nested tx throws (BEGIN inside BEGIN) and outer rollback cleans up', () => {
    const d = openDb();
    expect(() =>
      d.tx(() => {
        insertHistory(d, 'https://outer.example/');
        d.tx(() => insertHistory(d, 'https://inner.example/'));
      }),
    ).toThrow();
    expect(count(d, 'history')).toBe(0);
  });
});
