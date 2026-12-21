import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';

function openCorrupt(content: Buffer | string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dbr-'));
  const p = path.join(dir, 't.db');
  fs.writeFileSync(p, content);
  const db = new Db(p);
  return { dir, db, p };
}

describe('Db corruption recovery', () => {
  it('garbage file quarantines to .corrupt-* and boots fresh', () => {
    const { dir, db, p } = openCorrupt('this is not sqlite at all');
    expect(fs.existsSync(p)).toBe(true);
    expect(fs.readdirSync(dir).some((f) => f.includes('.corrupt-'))).toBe(true);
    expect(db.all("SELECT name FROM sqlite_master WHERE type = 'table'").length).toBeGreaterThan(0);
    db.close();
  });
  it('truncated header quarantines and boots fresh', () => {
    const { dir, db, p } = openCorrupt(Buffer.from('SQLite format 3\0garbage'));
    expect(fs.existsSync(p)).toBe(true);
    expect(fs.readdirSync(dir).some((f) => f.includes('.corrupt-'))).toBe(true);
    db.close();
  });
  it('zero-byte file boots fresh without quarantine (valid empty DB)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dbr0-'));
    const p = path.join(dir, 't.db');
    fs.writeFileSync(p, Buffer.alloc(0));
    const db = new Db(p);
    expect(fs.readdirSync(dir).some((f) => f.includes('.corrupt-'))).toBe(false);
    db.close();
  });
  it('fresh path boots fresh with schema', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dbr1-'));
    const db = new Db(path.join(dir, 't.db'));
    expect(fs.readdirSync(dir).some((f) => f.includes('.corrupt-'))).toBe(false);
    db.close();
  });
});
