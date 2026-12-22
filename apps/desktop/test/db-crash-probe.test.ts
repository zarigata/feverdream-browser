import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Db } from '../src/main/db';

const dirs: string[] = [];

function freshDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dbc-'));
  dirs.push(dir);
  return path.join(dir, 't.db');
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

describe('db crash / interrupted-write probe', () => {
  it('healthy data survives a close+reopen (persistence)', () => {
    const p = freshDir();
    const db = new Db(p);
    db.run(
      "INSERT INTO history (url, title, visited_at, visit_count) VALUES ('https://keep.example/', 'Keep', 123, 2)",
    );
    db.close();
    const reopened = new Db(p);
    const rows = reopened.all<{ url: string; visit_count: number }>('SELECT url, visit_count FROM history');
    expect(rows).toEqual([{ url: 'https://keep.example/', visit_count: 2 }]);
    expect(reopened.quarantinedBackup).toBeNull();
    reopened.close();
  });

  it('orphan -wal/-shm sidecars without a main file boot fresh and are not fatal', () => {
    const p = freshDir();
    fs.writeFileSync(`${p}-wal`, 'partial wal bytes');
    fs.writeFileSync(`${p}-shm`, 'partial shm bytes');
    const db = new Db(p);
    expect(fs.existsSync(p)).toBe(true);
    expect(db.all("SELECT name FROM sqlite_master WHERE type = 'table'").length).toBeGreaterThan(0);
    db.close();
  });

  it('valid header with mid-file corruption quarantines and preserves the original bytes', () => {
    const p = freshDir();
    const db = new Db(p);
    db.run(
      "INSERT INTO history (url, title, visited_at, visit_count) VALUES ('https://x.example/', 'X', 1, 1)",
    );
    db.close();
    // Corrupt live page 1 (bytes 100..200: schema cell area), not free space.
    const buf = fs.readFileSync(p);
    expect(buf.subarray(0, 16).toString('ascii')).toBe('SQLite format 3\0');
    for (let i = 100; i < 200; i++) buf[i] = 0xff;
    fs.writeFileSync(p, buf);
    const reopened = new Db(p);
    expect(reopened.quarantinedBackup).not.toBeNull();
    expect(fs.existsSync(reopened.quarantinedBackup!)).toBe(true);
    // The quarantined file keeps the corrupted bytes (for forensics/recovery).
    expect(fs.readFileSync(reopened.quarantinedBackup!).subarray(0, 16).toString('ascii')).toBe('SQLite format 3\0');
    expect(reopened.all("SELECT name FROM sqlite_master WHERE type = 'table'").length).toBeGreaterThan(0);
    reopened.close();
  });

  it('data written after quarantine goes to the fresh db, not the backup', () => {
    const p = freshDir();
    fs.writeFileSync(p, 'not sqlite');
    const db = new Db(p);
    expect(db.quarantinedBackup).not.toBeNull();
    db.run(
      "INSERT INTO history (url, title, visited_at, visit_count) VALUES ('https://after.example/', 'After', 5, 1)",
    );
    db.close();
    const reopened = new Db(p);
    expect(reopened.all<{ url: string }>('SELECT url FROM history')).toEqual([{ url: 'https://after.example/' }]);
    expect(reopened.quarantinedBackup).toBeNull();
    reopened.close();
  });
});
