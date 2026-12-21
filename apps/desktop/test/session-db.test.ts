import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';

let tmp = '';
let db: Db;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-session-')); });
afterEach(() => { db?.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const insert = (d: Db, position: number, url: string) =>
  d.run(
    "INSERT INTO tab_sessions (window_id, position, url, title, favicon, pinned, muted, group_id) VALUES ('last', ?, ?, '', NULL, 0, 0, NULL)",
    position, url,
  );

describe('tab_sessions storage (save/restore substrate)', () => {
  it('repeated saves replace atomically: second save keeps only its rows', () => {
    db = new Db(path.join(tmp, 't.db'));
    db.tx(() => { db.run("DELETE FROM tab_sessions WHERE window_id = 'last'"); insert(db, 0, 'https://a.example.com'); insert(db, 1, 'https://b.example.com'); });
    db.tx(() => { db.run("DELETE FROM tab_sessions WHERE window_id = 'last'"); insert(db, 0, 'https://c.example.com'); });
    const rows = db.all<{ url: string }>("SELECT url FROM tab_sessions WHERE window_id = 'last' ORDER BY position ASC");
    expect(rows.map((r) => r.url)).toEqual(['https://c.example.com']);
  });

  it('rollback on insert failure preserves the previous session', () => {
    db = new Db(path.join(tmp, 't.db'));
    db.tx(() => { db.run("DELETE FROM tab_sessions WHERE window_id = 'last'"); insert(db, 0, 'https://keep.example.com'); });
    expect(() => db.tx(() => { db.run("DELETE FROM tab_sessions WHERE window_id = 'last'"); insert(db, 0, 'https://new.example.com'); throw new Error('simulated crash'); })).toThrow('simulated crash');
    const rows = db.all<{ url: string }>("SELECT url FROM tab_sessions WHERE window_id = 'last' ORDER BY position ASC");
    expect(rows.map((r) => r.url)).toEqual(['https://keep.example.com']);
  });

  it('restore query tolerates empty table and preserves position order', () => {
    db = new Db(path.join(tmp, 't.db'));
    expect(db.all("SELECT url FROM tab_sessions WHERE window_id = 'last'")).toEqual([]);
    insert(db, 2, 'https://third.example.com');
    insert(db, 0, 'https://first.example.com');
    insert(db, 1, 'https://second.example.com');
    expect(db.all<{ url: string }>("SELECT url FROM tab_sessions WHERE window_id = 'last' ORDER BY position ASC").map((r) => r.url))
      .toEqual(['https://first.example.com', 'https://second.example.com', 'https://third.example.com']);
  });
});
