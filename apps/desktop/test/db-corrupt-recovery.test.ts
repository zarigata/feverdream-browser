import { describe, it, expect, afterEach, vi } from 'vitest';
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

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-db-corrupt-'));
  dirs.push(dir);
  return path.join(dir, 'test.db');
}

describe('Db corrupt / interrupted input recovery', () => {
  it('missing file is created fresh with schema', () => {
    const p = fixture();
    const db = new Db(p);
    expect(fs.existsSync(p)).toBe(true);
    db.run("INSERT INTO meta (key, value) VALUES ('k', 'v')");
    expect(db.get<{ value: string }>("SELECT value FROM meta WHERE key = 'k'")?.value).toBe('v');
    db.close();
  });

  it('zero-byte file is a valid empty database', () => {
    const p = fixture();
    fs.writeFileSync(p, '');
    const db = new Db(p);
    db.run("INSERT INTO meta (key, value) VALUES ('k', 'v')");
    expect(db.get<{ value: string }>("SELECT value FROM meta WHERE key = 'k'")?.value).toBe('v');
    db.close();
  });

  it('garbage-bytes file is quarantined and a fresh database opens', () => {
    const p = fixture();
    fs.writeFileSync(p, Buffer.from('this is not sqlite at all'));
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    let db: Db;
    try {
      db = new Db(p);
    } finally {
      spy.mockRestore();
    }
    // Quarantine preserved the corrupt bytes for inspection.
    const backups = fs.readdirSync(path.dirname(p)).filter((f) => f.includes('.corrupt'));
    expect(backups.length).toBeGreaterThanOrEqual(1);
    // Fresh database is usable.
    db.run("INSERT INTO meta (key, value) VALUES ('k', 'v')");
    expect(db.get<{ value: string }>("SELECT value FROM meta WHERE key = 'k'")?.value).toBe('v');
    db.close();
  });

  it('file truncated mid-header is quarantined, not silently accepted', () => {
    const good = fixture();
    const db0 = new Db(good);
    db0.run("INSERT INTO meta (key, value) VALUES ('keep', 'me')");
    db0.close();
    const bytes = fs.readFileSync(good);
    const p = fixture();
    fs.writeFileSync(p, bytes.subarray(0, 12)); // partial 'SQLite format 3' header
    const db = new Db(p);
    // Fresh database, not the truncated one.
    expect(db.get<{ value: string }>("SELECT value FROM meta WHERE key = 'keep'")).toBeUndefined();
    db.close();
  });

  it('data written before a clean close survives reopen', () => {
    const p = fixture();
    const db0 = new Db(p);
    db0.run("INSERT INTO meta (key, value) VALUES ('user', 'data')");
    db0.close();
    const db1 = new Db(p);
    expect(db1.get<{ value: string }>("SELECT value FROM meta WHERE key = 'user'")?.value).toBe('data');
    db1.close();
  });

  it('path in a non-existent nested directory is created', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-db-nested-'));
    dirs.push(dir);
    const p = path.join(dir, 'a', 'b', 'test.db');
    const db = new Db(p);
    db.run("INSERT INTO meta (key, value) VALUES ('k', 'v')");
    expect(db.get<{ value: string }>("SELECT value FROM meta WHERE key = 'k'")?.value).toBe('v');
    db.close();
  });
});
