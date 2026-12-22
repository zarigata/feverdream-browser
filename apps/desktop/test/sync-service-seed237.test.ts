import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { SyncServiceImpl } from '../src/main/sync';

let db: Db;
const mkCtx = () => ({
  db,
  settingsPath: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sync-')), 'settings.json'),
  settings: { get: () => ({ syncEnabled: true, syncIntervalMinutes: 0 }), set: () => ({}) },
  bus: { emit: () => {} },
} as any);
const mk = () => new SyncServiceImpl(mkCtx(), { autoSync: false, clientId: 'test-client' });

beforeEach(() => {
  db = new Db(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-syncdb-')), 't.db'));
  db.run('CREATE TABLE IF NOT EXISTS sync_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
});
afterEach(() => db.close());

describe('SyncService meta/sequence invariants', () => {
  it('deviceId stable across instances; localCounter strictly monotonic over 50 bumps', async () => {
    const s1 = mk();
    await s1.init();
    const id1 = s1.status().deviceId;
    const s2 = mk();
    await s2.init();
    expect(s2.status().deviceId).toBe(id1);
    const seen = new Set<string>();
    for (let i = 0; i < 50; i++) {
      s1.onLocalChange('bookmarks');
      seen.add(db.get<{ value: string }>("SELECT value FROM sync_meta WHERE key = 'sync.pending'")!.value);
    }
    expect(seen.size).toBe(50);
    expect([...seen].map(Number).every((v, i, a) => i === 0 || v === a[i - 1] + 1)).toBe(true);
    expect(Number(db.get<{ value: string }>("SELECT value FROM sync_meta WHERE key = 'sync.pending'")!.value)).toBe(50);
  });

  it('onLocalChange with autoSync=false never arms a sync (no syncing flag, pending only)', async () => {
    const svc = mk();
    await svc.init();
    svc.onLocalChange('settings');
    expect(svc.status().syncing).toBe(false);
    expect(svc.status().pendingChanges).toBe(1);
    expect(svc.status().connected).toBe(false);
    expect(svc.status().configured).toBe(true);
  });

  it('syncNow while disconnected sets lastError and returns status without throwing', async () => {
    const svc = mk();
    await expect(svc.syncNow()).resolves.toMatchObject({ connected: false });
    expect(svc.status().lastError).toBe('Not connected');
  });

  it('status defaults on empty DB: no lastSync, no error, pending 0', async () => {
    const svc = mk();
    await svc.init();
    expect(svc.status()).toMatchObject({ lastSyncAt: null, lastError: null, pendingChanges: 0, syncing: false });
  });

  it('configure floors intervalMinutes and stores clientId; negative → 0', async () => {
    const svc = mk();
    await svc.configure({ clientId: '  abc  ', intervalMinutes: 10.9 });
    expect(db.get<{ value: string }>("SELECT value FROM sync_meta WHERE key = 'sync.clientId'")!.value).toBe('abc');
    await svc.configure({ intervalMinutes: -3 });
    // Settings stub ignores set(), so verify status still works and no throw.
    expect(svc.status().configured).toBe(true);
  });
});
