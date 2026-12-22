import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';

describe('Db corrupt fixture quarantine', () => {
  it('garbage file is quarantined to .corrupt-* and a fresh writable DB opens', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dbq-'));
    const p = path.join(dir, 'profile.db');
    fs.writeFileSync(p, 'this is not sqlite at all');
    const db = new Db(p);
    expect(db.quarantinedBackup).toMatch(/\.corrupt-\d+-\d+$/);
    expect(fs.existsSync(db.quarantinedBackup!)).toBe(true);
    expect(fs.readFileSync(db.quarantinedBackup!, 'utf8')).toBe('this is not sqlite at all');
    db.run('INSERT INTO meta (key, value) VALUES (?, ?)', 'probe', '1');
    expect(db.get<{ value: string }>('SELECT value FROM meta WHERE key = ?', 'probe')?.value).toBe('1');
    db.close();
  });

  it('truncated header (15 bytes) is also quarantined', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dbq2-'));
    const p = path.join(dir, 't.db');
    fs.writeFileSync(p, Buffer.from('SQLite format 3'));
    const db = new Db(p);
    expect(db.quarantinedBackup).not.toBeNull();
    expect(fs.existsSync(db.quarantinedBackup!)).toBe(true);
    db.close();
  });

  it('healthy empty file initializes normally without quarantine', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dbq3-'));
    const p = path.join(dir, 'fresh.db');
    const db = new Db(p);
    expect(db.quarantinedBackup).toBeNull();
    expect(db.get<{ name: string }>("SELECT name FROM sqlite_master WHERE type='table' AND name='meta'")?.name).toBe('meta');
    db.close();
  });

  it('sidecars are moved with the quarantined DB', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dbq4-'));
    const p = path.join(dir, 't.db');
    fs.writeFileSync(p, 'garbage');
    fs.writeFileSync(`${p}-wal`, 'wal-data');
    const db = new Db(p);
    expect(fs.existsSync(`${db.quarantinedBackup}-wal`)).toBe(true);
    expect(fs.readFileSync(`${db.quarantinedBackup}-wal`, 'utf8')).toBe('wal-data');
    db.close();
  });
});
