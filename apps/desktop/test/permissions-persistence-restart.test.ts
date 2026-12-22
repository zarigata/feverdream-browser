import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { PermissionService } from '../src/main/permissions';
import type { AppContext } from '../src/main/contracts';

const dirs: string[] = [];
const dbs: Db[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_700_000_000_000);
});

afterEach(() => {
  vi.useRealTimers();
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

function open(pathStr?: string) {
  const p = pathStr ?? path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-perm-')), 'test.db');
  if (!pathStr) dirs.push(path.dirname(p));
  const db = new Db(p);
  dbs.push(db);
  return { db, p, svc: new PermissionService({ db } as unknown as AppContext) };
}

describe('PermissionService persistence across restarts', () => {
  it('allow/deny decisions persist; unknown (origin, permission) defaults to ask', () => {
    const { db, p, svc } = open();
    svc.set('https://a.example', 'camera', 'allow');
    svc.set('https://a.example', 'microphone', 'deny');
    db.close();
    const second = open(p);
    expect(second.svc.check('https://a.example', 'camera')).toBe('allow');
    expect(second.svc.check('https://a.example', 'microphone')).toBe('deny');
    expect(second.svc.check('https://a.example', 'geolocation')).toBe('ask');
    expect(second.svc.check('https://other.example', 'camera')).toBe('ask');
  });

  it('request() short-circuits on stored decisions without prompting', async () => {
    const { svc } = open();
    svc.set('https://a.example', 'camera', 'allow');
    svc.set('https://a.example', 'microphone', 'deny');
    await expect(svc.request(null, 'https://a.example', 'camera')).resolves.toBe(true);
    await expect(svc.request(null, 'https://a.example', 'microphone')).resolves.toBe(false);
  });

  it("set(..., 'ask') deletes the row (back to default-deny prompt)", () => {
    const { db, p, svc } = open();
    svc.set('https://a.example', 'camera', 'allow');
    svc.set('https://a.example', 'camera', 'ask');
    expect(svc.check('https://a.example', 'camera')).toBe('ask');
    db.close();
    expect(open(p).svc.check('https://a.example', 'camera')).toBe('ask');
  });

  it('re-set overwrites the decision and bumps updatedAt', () => {
    const { svc } = open();
    vi.setSystemTime(1_700_000_000_000);
    svc.set('https://a.example', 'camera', 'allow');
    vi.setSystemTime(1_700_000_005_000);
    svc.set('https://a.example', 'camera', 'deny');
    const rows = svc.list();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ origin: 'https://a.example', permission: 'camera', decision: 'deny', updatedAt: 1_700_000_005_000 });
  });

  it('clear(origin) removes only that origin; clear() wipes all', () => {
    const { svc } = open();
    svc.set('https://a.example', 'camera', 'allow');
    svc.set('https://b.example', 'camera', 'deny');
    svc.clear('https://a.example');
    expect(svc.check('https://a.example', 'camera')).toBe('ask');
    expect(svc.check('https://b.example', 'camera')).toBe('deny');
    svc.clear();
    expect(svc.list()).toHaveLength(0);
  });

  it('tampered decision value in the row is returned verbatim by check (documented)', () => {
    // check() trusts the DB row; there is no validation layer. Pin the
    // behavior so a future CHECK constraint or validation is a deliberate
    // change, not a silent one.
    const { db, p, svc } = open();
    db.run("INSERT INTO permissions (origin, permission, decision, updated_at) VALUES (?, ?, ?, ?)", 'https://a.example', 'camera', 'maybe', 1);
    expect((svc.check('https://a.example', 'camera') as string)).toBe('maybe');
    expect(open(p).svc.list()[0]!.decision).toBe('maybe');
  });
});
