import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { PermissionService } from '../src/main/permissions';

let db: Db;
const mk = () => new PermissionService({ db, bus: { emit: () => {} } } as any);
beforeEach(() => {
  db = new Db(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-perm-')), 't.db'));
  db.run('CREATE TABLE IF NOT EXISTS permissions (origin TEXT NOT NULL, permission TEXT NOT NULL, decision TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (origin, permission))');
});
afterEach(() => db.close());

describe('PermissionService restart/persistence', () => {
  it('set/check/clear persist across new service instance (restart)', () => {
    mk().set('https://a.example', 'camera', 'allow');
    mk().set('https://a.example', 'microphone', 'deny');
    expect(mk().check('https://a.example', 'camera')).toBe('allow');
    expect(mk().check('https://a.example', 'microphone')).toBe('deny');
    expect(mk().check('https://a.example', 'geolocation')).toBe('ask');
    expect(mk().list()).toHaveLength(2);
    mk().set('https://a.example', 'camera', 'ask'); // ask deletes the row
    expect(mk().check('https://a.example', 'camera')).toBe('ask');
    mk().clear('https://a.example');
    expect(mk().list()).toEqual([]);
  });

  it('stored allow/deny short-circuit: handler never invoked', async () => {
    let called = 0;
    const svc = new PermissionService({ db, bus: { emit: () => {} } } as any, { onPending: () => called++ });
    svc.set('https://s.example', 'camera', 'allow');
    svc.set('https://s.example', 'microphone', 'deny');
    await expect(svc.request(null, 'https://s.example', 'camera')).resolves.toBe(true);
    await expect(svc.request(null, 'https://s.example', 'microphone')).resolves.toBe(false);
    expect(called).toBe(0);
  });

  it('respond remember=true persists decision; remember=false does not', async () => {
    let captured: { id: string; resolve: (allow: boolean) => void } | null = null;
    const svc = new PermissionService({ db, bus: { emit: () => {} } } as any, {
      onPending: (_req, resolve) => { captured = { id: _req.id, resolve }; },
    });
    const p = svc.request(null, 'https://r.example', 'camera');
    svc.respond(captured!.id, 'allow', true);
    await expect(p).resolves.toBe(true);
    expect(mk().check('https://r.example', 'camera')).toBe('allow');
    const p2 = svc.request(null, 'https://r2.example', 'camera');
    svc.respond(captured!.id, 'deny', false);
    await expect(p2).resolves.toBe(false);
    expect(mk().check('https://r2.example', 'camera')).toBe('ask');
  });

  it('double respond: first wins, second is no-op; resolveOnce guards handler double-resolve', async () => {
    let id1 = ''; let resolvers: ((a: boolean) => void)[] = [];
    const svc = new PermissionService({ db, bus: { emit: () => {} } } as any, {
      onPending: (req, resolve) => { id1 = req.id; resolvers.push(resolve); },
    });
    const p = svc.request(null, 'https://d.example', 'camera');
    resolvers[0](true);
    resolvers[0](false);
    svc.respond(id1, 'deny', false);
    await expect(p).resolves.toBe(true);
  });

  it('timeout settles as deny without persisting (fake timers)', async () => {
    vi.useFakeTimers();
    const svc = new PermissionService({ db, bus: { emit: () => {} } } as any, { onPending: () => {} });
    const p = svc.request(null, 'https://t.example', 'camera');
    let settled = false;
    void p.then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(119_999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expect(p).resolves.toBe(false);
    expect(mk().check('https://t.example', 'camera')).toBe('ask');
    vi.useRealTimers();
  });
});
