import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';

let tmp = '';
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-db-rec-')); });
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

function seedMeta(dbPath: string): void {
  const db = new Db(dbPath);
  db.run("INSERT INTO meta (key, value) VALUES ('seed', 'keep-me')");
  db.run("INSERT INTO bookmarks (id, url, title, folder, sort_order, created_at, updated_at) VALUES ('b1', 'https://example.com/', 'Example', '', 0, 1, 1)");
  db.close();
}
const metaValue = (db: Db) => (db.raw.prepare("SELECT value FROM meta WHERE key = 'seed'").get() as { value: string } | undefined)?.value;

describe('Db recovery: empty, bad, interrupted, missing', () => {
  it('missing file creates a fresh usable DB', () => {
    const db = new Db(path.join(tmp, 'missing.db'));
    expect(db.quarantinedBackup).toBeNull();
    expect(db.raw.prepare('SELECT count(*) AS c FROM bookmarks').get()).toBeTruthy();
    db.close();
  });

  it('valid DB survives close/reopen with data intact (restart)', () => {
    const p = path.join(tmp, 'ok.db');
    seedMeta(p);
    const db = new Db(p);
    expect(metaValue(db)).toBe('keep-me');
    expect((db.raw.prepare('SELECT count(*) AS c FROM bookmarks').get() as { c: number }).c).toBe(1);
    db.close();
  });

  it('interrupted write (WAL sidecar present, main file valid) recovers intact', () => {
    const p = path.join(tmp, 'wal.db');
    seedMeta(p);
    // Simulate a crash mid-write: stray empty WAL sidecar left behind.
    fs.writeFileSync(p + '-wal', Buffer.alloc(0));
    const db = new Db(p);
    expect(db.quarantinedBackup).toBeNull();
    expect(metaValue(db)).toBe('keep-me');
    db.close();
  });

  it('header-only file (SQLite magic, no pages) quarantines and starts fresh', () => {
    const p = path.join(tmp, 'header.db');
    fs.writeFileSync(p, Buffer.from('SQLite format 3\0', 'latin1'));
    const db = new Db(p);
    expect(db.quarantinedBackup).toBeTruthy();
    expect(fs.existsSync(db.quarantinedBackup as string)).toBe(true);
    expect((db.raw.prepare('SELECT count(*) AS c FROM bookmarks').get() as { c: number }).c).toBe(0);
    db.close();
  });

  it('corrupt DB preserves original bytes in quarantine (data intact for forensics)', () => {
    const p = path.join(tmp, 'bad.db');
    const bytes = Buffer.alloc(2048, 0xcd);
    fs.writeFileSync(p, bytes);
    const db = new Db(p);
    expect(db.quarantinedBackup).toBeTruthy();
    expect(fs.readFileSync(db.quarantinedBackup as string).equals(bytes)).toBe(true);
    expect(fs.existsSync(p)).toBe(true); // fresh file recreated
    db.close();
  });
});
