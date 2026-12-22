import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { PermissionService } from '../src/main/permissions';
import type { AppContext } from '../src/main/contracts';

const dirs: string[] = [];
const dbs: Db[] = [];

function openService(onPending?: (req: { id: string }, resolve: (allow: boolean) => void) => void) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-perm-'));
  dirs.push(dir);
  const db = new Db(path.join(dir, 'test.db'));
  dbs.push(db);
  const ctx = { db, bus: { emit() {}, on() {} } } as unknown as AppContext;
  return new PermissionService(ctx, onPending ? { onPending: onPending as never } : {});
}

afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

describe('PermissionService settle idempotency and pending cleanup', () => {
  it('stored allow/deny short-circuit without a pending request', async () => {
    const svc = openService();
    svc.set('https://a.example', 'camera', 'allow');
    svc.set('https://b.example', 'camera', 'deny');
    await expect(svc.request('tab-1', 'https://a.example', 'camera')).resolves.toBe(true);
    await expect(svc.request('tab-1', 'https://b.example', 'camera')).resolves.toBe(false);
    expect(svc.check('https://c.example', 'camera')).toBe('ask');
  });

  it('double respond: first wins, second is a no-op', async () => {
    let pendingId = '';
    const svc = openService((req) => { pendingId = req.id; });
    const promise = svc.request('tab-1', 'https://a.example', 'microphone');
    svc.respond(pendingId, 'allow', true);
    svc.respond(pendingId, 'deny', true); // settled guard: ignored
    await expect(promise).resolves.toBe(true);
    expect(svc.check('https://a.example', 'microphone')).toBe('allow');
    expect(svc.list()).toHaveLength(1);
  });

  it('respond with remember=false resolves but does not persist', async () => {
    let pendingId = '';
    const svc = openService((req) => { pendingId = req.id; });
    const promise = svc.request('tab-1', 'https://a.example', 'geolocation');
    svc.respond(pendingId, 'allow', false);
    await expect(promise).resolves.toBe(true);
    expect(svc.check('https://a.example', 'geolocation')).toBe('ask');
    expect(svc.list()).toHaveLength(0);
  });

  it('handler resolveOnce wins over a later respond()', async () => {
    let captured: ((allow: boolean) => void) | undefined;
    let pendingId = '';
    const svc = openService((req, resolve) => { pendingId = req.id; captured = resolve; });
    const promise = svc.request('tab-1', 'https://a.example', 'notifications');
    captured!(false);
    svc.respond(pendingId, 'allow', true); // too late: already settled
    await expect(promise).resolves.toBe(false);
    expect(svc.check('https://a.example', 'notifications')).toBe('ask');
  });

  it('respond on unknown id is a no-op and does not throw', () => {
    const svc = openService();
    expect(() => svc.respond('no-such-id', 'allow', true)).not.toThrow();
    expect(svc.list()).toHaveLength(0);
  });

  it('concurrent pending requests for different origins settle independently', async () => {
    const ids = new Map<string, string>();
    const svc = openService((req) => { ids.set(req.origin, req.id); });
    const p1 = svc.request('tab-1', 'https://a.example', 'camera');
    const p2 = svc.request('tab-2', 'https://b.example', 'camera');
    svc.respond(ids.get('https://b.example')!, 'deny', true);
    svc.respond(ids.get('https://a.example')!, 'allow', true);
    await expect(p1).resolves.toBe(true);
    await expect(p2).resolves.toBe(false);
    expect(svc.check('https://a.example', 'camera')).toBe('allow');
    expect(svc.check('https://b.example', 'camera')).toBe('deny');
  });
});
