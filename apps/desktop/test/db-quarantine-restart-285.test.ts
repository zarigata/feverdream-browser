import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

describe('Db corrupt quarantine 285', () => {
  it('garbage file → quarantined backup, fresh usable DB, original moved', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-db285-')); dirs.push(dir);
    const file = path.join(dir, 'profile.db');
    fs.writeFileSync(file, 'this is not sqlite at all');
    const db = new Db(file);
    expect(db.quarantinedBackup).toMatch(/\.corrupt-\d+-\d+$/);
    expect(fs.existsSync(db.quarantinedBackup!)).toBe(true);
    expect(fs.readFileSync(db.quarantinedBackup!, 'utf8')).toBe('this is not sqlite at all');
    db.run("INSERT INTO meta (key, value) VALUES ('k', 'v')");
    expect(db.get<{ value: string }>('SELECT value FROM meta WHERE key = ?', 'k')?.value).toBe('v');
    db.close();
    // Restart: fresh DB now valid, no second quarantine.
    const db2 = new Db(file);
    expect(db2.quarantinedBackup).toBeNull();
    expect(db2.get<{ value: string }>('SELECT value FROM meta WHERE key = ?', 'k')?.value).toBe('v');
    db2.close();
  });

  it('empty file (0 bytes) → treated as new DB, no quarantine', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-db285b-')); dirs.push(dir);
    const file = path.join(dir, 'fresh.db');
    fs.writeFileSync(file, '');
    const db = new Db(file);
    expect(db.quarantinedBackup).toBeNull();
    db.run("INSERT INTO meta (key, value) VALUES ('x', '1')");
    db.close();
  });

  it('valid DB survives restart with data intact, no quarantine', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-db285c-')); dirs.push(dir);
    const file = path.join(dir, 'ok.db');
    const db = new Db(file);
    db.run("INSERT INTO meta (key, value) VALUES ('persist', 'yes')");
    db.close();
    const db2 = new Db(file);
    expect(db2.quarantinedBackup).toBeNull();
    expect(db2.get<{ value: string }>('SELECT value FROM meta WHERE key = ?', 'persist')?.value).toBe('yes');
    db2.close();
  });
});
