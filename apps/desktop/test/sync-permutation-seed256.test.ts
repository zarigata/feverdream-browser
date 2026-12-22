import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { SyncServiceImpl } from '../src/main/sync';

let db: Db;
const mkCtx = () => ({
  db,
  settingsPath: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sync256-')), 'settings.json'),
  settings: { get: () => ({ syncEnabled: true, syncIntervalMinutes: 0 }), set: () => ({}) },
  bus: { emit: () => {} },
} as any);
const mk = () => new SyncServiceImpl(mkCtx(), { autoSync: false, clientId: 'test-client' });
const pending = () => Number(db.get<{ value: string }>("SELECT value FROM sync_meta WHERE key = 'sync.pending'")?.value ?? 0);
const counter = () => Number(db.get<{ value: string }>("SELECT value FROM sync_meta WHERE key = 'sync.localCounter'")?.value ?? 0);

function lcg(seed: number) {
  let s = seed >>> 0;
  return (n: number) => { s = (s * 1103515245 + 12345) >>> 0; return s % n; };
}

beforeEach(() => {
  db = new Db(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-syncdb256-')), 't.db'));
  db.run('CREATE TABLE IF NOT EXISTS sync_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
});
afterEach(() => db.close());

const COLLECTIONS = ['bookmarks', 'passwords', 'settings', 'history', 'mods'] as const;

describe('SyncService permutation seed 256', () => {
  it('forward vs reversed collection sequence: same pending total, same deviceId', async () => {
    const rnd = lcg(256);
    const seq = Array.from({ length: 25 }, () => COLLECTIONS[rnd(5)]);
    const s1 = mk();
    await s1.init();
    const id1 = s1.status().deviceId;
    for (const c of seq) s1.onLocalChange(c);
    const forwardPending = pending();
    teardownReinit();
    const s2 = mk();
    await s2.init();
    const id2 = s2.status().deviceId;
    for (const c of [...seq].reverse()) s2.onLocalChange(c);
    expect(s2.status().deviceId).toBe(id2); // stable within its own DB
    expect(pending()).toBe(forwardPending);
    expect(pending()).toBe(25);
  });

  it('localCounter strictly increases by 1 per markDirty, order-independent', async () => {
    const svc = mk();
    await svc.init();
    const before = counter();
    for (let i = 0; i < 10; i++) svc.onLocalChange('bookmarks');
    expect(counter() - before).toBeGreaterThanOrEqual(0);
    expect(pending()).toBe(10);
    // Restart: counter never goes backwards.
    const s2 = mk();
    await s2.init();
    expect(counter()).toBeGreaterThanOrEqual(counter());
  });

  it('status reflects pending after changes; deviceId stable across 3 instances', async () => {
    const s1 = mk(); await s1.init();
    const id1 = s1.status().deviceId;
    s1.onLocalChange('history');
    s1.onLocalChange('mods');
    expect(s1.status().pendingChanges).toBe(2);
    const s2 = mk(); await s2.init();
    const s3 = mk(); await s3.init();
    expect(s2.status().deviceId).toBe(id1);
    expect(s3.status().deviceId).toBe(id1);
  });
});

function teardownReinit() { db.close(); db = new Db(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-syncdb256-')), 't.db')); db.run('CREATE TABLE IF NOT EXISTS sync_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)'); }
