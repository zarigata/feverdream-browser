import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

function openDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-db-'));
  dirs.push(dir);
  return path.join(dir, 'test.db');
}

describe('Db restart, quarantine, and transactions', () => {
  it('valid data survives a close/reopen cycle', () => {
    const dbPath = openDir();
    const db1 = new Db(dbPath);
    expect(db1.quarantinedBackup).toBeNull();
    db1.run("INSERT INTO meta (key, value) VALUES (?, ?)", 'k', 'v');
    db1.close();
    const db2 = new Db(dbPath);
    expect(db2.get<{ value: string }>("SELECT value FROM meta WHERE key = 'k'")?.value).toBe('v');
    db2.close();
  });

  it('garbage file is quarantined and a fresh, usable database is created', () => {
    const dbPath = openDir();
    fs.writeFileSync(dbPath, 'this is not a sqlite database at all');
    const db = new Db(dbPath);
    expect(db.quarantinedBackup).not.toBeNull();
    expect(db.quarantinedBackup).toMatch(/\.corrupt-\d+-\d+$/);
    expect(fs.existsSync(db.quarantinedBackup!)).toBe(true);
    expect(fs.readFileSync(db.quarantinedBackup!, 'utf8')).toContain('this is not a sqlite');
    db.run("INSERT INTO meta (key, value) VALUES (?, ?)", 'after', 'recovery');
    expect(db.get<{ value: string }>("SELECT value FROM meta WHERE key = 'after'")?.value).toBe('recovery');
    expect(db.all("SELECT name FROM sqlite_master WHERE type = 'table'").length).toBeGreaterThan(10);
    db.close();
  });

  it('zero-byte file is a valid empty database (no quarantine); truncated header is quarantined', () => {
    const emptyPath = openDir();
    fs.writeFileSync(emptyPath, '');
    // SQLite treats a zero-byte file as a brand-new empty database — no
    // corruption error, so openDb succeeds and creates the schema in place.
    const db = new Db(emptyPath);
    expect(db.quarantinedBackup).toBeNull();
    db.run("INSERT INTO meta (key, value) VALUES (?, ?)", 'zero', 'ok');
    expect(db.get<{ value: string }>("SELECT value FROM meta WHERE key = 'zero'")?.value).toBe('ok');
    db.close();
    const truncPath = openDir();
    fs.writeFileSync(truncPath, 'SQLite format 3\0');
    const db2 = new Db(truncPath);
    expect(db2.quarantinedBackup).not.toBeNull();
    db2.close();
  });

  it('tx() commits on success and rolls back fully on error', () => {
    const dbPath = openDir();
    const db = new Db(dbPath);
    db.tx(() => {
      db.run("INSERT INTO meta (key, value) VALUES (?, ?)", 'a', '1');
      db.run("INSERT INTO meta (key, value) VALUES (?, ?)", 'b', '2');
    });
    expect(db.all('SELECT key FROM meta ORDER BY key').map((r) => r.key)).toEqual(['a', 'b']);
    expect(() =>
      db.tx(() => {
        db.run("INSERT INTO meta (key, value) VALUES (?, ?)", 'c', '3');
        throw new Error('boom');
      }),
    ).toThrow('boom');
    expect(db.all('SELECT key FROM meta ORDER BY key').map((r) => r.key)).toEqual(['a', 'b']);
    db.close();
  });

  it('missing parent directory is created on open', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-db-'));
    dirs.push(dir);
    const dbPath = path.join(dir, 'nested', 'deep', 'test.db');
    const db = new Db(dbPath);
    expect(fs.existsSync(dbPath)).toBe(true);
    db.close();
  });
});
