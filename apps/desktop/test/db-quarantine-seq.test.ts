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

function freshDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dbq-'));
  dirs.push(dir);
  return dir;
}

describe('Db quarantine on corrupt open', () => {
  it('garbage file is quarantined; fresh DB opens and accepts writes', () => {
    const dir = freshDir();
    const dbPath = path.join(dir, 'test.db');
    fs.writeFileSync(dbPath, 'this is not a sqlite database at all', 'utf8');
    const db = new Db(dbPath);
    expect(db.quarantinedBackup).toMatch(/\.corrupt-\d+-\d+$/);
    expect(fs.existsSync(db.quarantinedBackup!)).toBe(true);
    expect(fs.readFileSync(db.quarantinedBackup!, 'utf8')).toContain('not a sqlite');
    db.run('INSERT INTO meta (key, value) VALUES (?, ?)', 'probe', 'ok');
    expect(db.get<{ value: string }>('SELECT value FROM meta WHERE key = ?', 'probe')?.value).toBe('ok');
    db.close();
  });

  it('truncated header (15 bytes) is quarantined', () => {
    const dir = freshDir();
    const dbPath = path.join(dir, 'test.db');
    fs.writeFileSync(dbPath, Buffer.from('SQLite format 3', 'ascii')); // 15 bytes, magic incomplete
    const db = new Db(dbPath);
    expect(db.quarantinedBackup).not.toBeNull();
    db.close();
  });

  it('valid header + corrupt page 1 triggers quarantine via integrity check', () => {
    const dir = freshDir();
    const dbPath = path.join(dir, 'test.db');
    const seed = new Db(dbPath);
    seed.run('INSERT INTO meta (key, value) VALUES (?, ?)', 'seed', '1');
    seed.close();
    // Corrupt live schema cells in page 1 (bytes 100..200), as in v0.2.67.
    const buf = fs.readFileSync(dbPath);
    for (let i = 100; i < 200 && i < buf.length; i++) buf[i] = 0xff;
    fs.writeFileSync(dbPath, buf);
    const db = new Db(dbPath);
    expect(db.quarantinedBackup).not.toBeNull();
    expect(db.get<{ value: string }>('SELECT value FROM meta WHERE key = ?', 'seed')).toBeUndefined();
    db.run('INSERT INTO meta (key, value) VALUES (?, ?)', 'after', 'recovery');
    expect(db.get<{ value: string }>('SELECT value FROM meta WHERE key = ?', 'after')?.value).toBe('recovery');
    db.close();
  });

  it('orphan -wal/-shm without a main DB do not block a fresh open', () => {
    const dir = freshDir();
    const dbPath = path.join(dir, 'test.db');
    fs.writeFileSync(`${dbPath}-wal`, Buffer.from([1, 2, 3]));
    fs.writeFileSync(`${dbPath}-shm`, Buffer.from([4, 5, 6]));
    const db = new Db(dbPath);
    expect(db.quarantinedBackup).toBeNull();
    db.run('INSERT INTO meta (key, value) VALUES (?, ?)', 'probe', 'ok');
    expect(db.get<{ value: string }>('SELECT value FROM meta WHERE key = ?', 'probe')?.value).toBe('ok');
    db.close();
  });

  it('healthy reopen does not quarantine', () => {
    const dir = freshDir();
    const dbPath = path.join(dir, 'test.db');
    const first = new Db(dbPath);
    first.run('INSERT INTO meta (key, value) VALUES (?, ?)', 'k', 'v');
    first.close();
    const second = new Db(dbPath);
    expect(second.quarantinedBackup).toBeNull();
    expect(second.get<{ value: string }>('SELECT value FROM meta WHERE key = ?', 'k')?.value).toBe('v');
    second.close();
  });
});
