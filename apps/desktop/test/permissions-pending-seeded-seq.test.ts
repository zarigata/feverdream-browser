import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { PermissionService } from '../src/main/permissions';
import type { AppContext } from '../src/main/contracts';
import type { PermissionRequestPayload } from '../src/shared/types';

const dirs: string[] = [];
const dbs: Db[] = [];
const T0 = 1_700_000_000_000;
const TIMEOUT = 120_000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});

afterEach(() => {
  vi.useRealTimers();
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

function openService() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-perm-'));
  dirs.push(dir);
  const db = new Db(path.join(dir, 'test.db'));
  dbs.push(db);
  const pending: PermissionRequestPayload[] = [];
  const ctx = { db, bus: { emit() {}, on() {} } } as unknown as AppContext;
  const svc = new PermissionService(ctx, {
    onPending: (req) => { pending.push(req); },
  });
  return { db, svc, pending };
}

/** Deterministic LCG (seed 42) picking origins x permissions. */
function genRequests(seed: number, n: number) {
  let s = seed >>> 0;
  const next = () => { s = (s * 1664525 + 1013904223) >>> 0; return s; };
  const origins = ['https://a.example', 'https://b.example', 'https://c.example'];
  const perms = ['camera', 'microphone', 'notifications'];
  return Array.from({ length: n }, () => ({
    origin: origins[next() % 3]!,
    permission: perms[next() % 3]!,
  }));
}

describe('PermissionService pending sequences (seed 42)', () => {
  it('all-timeout sequence settles every request false and stores nothing', async () => {
    const { svc, pending } = openService();
    const requests = genRequests(42, 9);
    const promises = requests.map((r) => svc.request('tab-1', r.origin, r.permission));
    expect(pending).toHaveLength(9);
    await vi.advanceTimersByTimeAsync(TIMEOUT - 1);
    expect(svc.list()).toHaveLength(0); // nothing settled yet
    await vi.advanceTimersByTimeAsync(1); // exactly 120_000ms
    await expect(Promise.all(promises)).resolves.toEqual(Array(9).fill(false));
    expect(svc.list()).toHaveLength(0); // timeouts do not remember
  });

  it('all-responded sequence converges to the same stored decisions as one pass', async () => {
    const { svc, pending } = openService();
    const requests = genRequests(42, 9);
    const promises = requests.map((r) => svc.request(null, r.origin, r.permission));
    pending.forEach((req, i) => {
      const decide = i % 2 === 0; // alternate allow/deny
      svc.respond(req.id, decide ? 'allow' : 'deny', true);
    });
    await expect(Promise.all(promises)).resolves.toEqual(
      requests.map((_, i) => i % 2 === 0),
    );
    const first = Object.fromEntries(
      svc.list().map((r) => [`${r.origin}|${r.permission}`, r.decision]),
    );
    // Equivalent sequence: same requests, all at once in a fresh service.
    const { svc: svc2, pending: pending2 } = openService();
    const promises2 = requests.map((r) => svc2.request(null, r.origin, r.permission));
    pending2.forEach((req, i) => svc2.respond(req.id, i % 2 === 0 ? 'allow' : 'deny', true));
    await Promise.all(promises2);
    const second = Object.fromEntries(
      svc2.list().map((r) => [`${r.origin}|${r.permission}`, r.decision]),
    );
    expect(second).toEqual(first);
  });

  it('late respond after timeout is a no-op; stored decisions short-circuit', async () => {
    const { svc, pending } = openService();
    const promise = svc.request('tab-1', 'https://a.example', 'camera');
    const id = pending[0]!.id;
    await vi.advanceTimersByTimeAsync(TIMEOUT);
    await expect(promise).resolves.toBe(false);
    expect(() => svc.respond(id, 'allow', true)).not.toThrow();
    expect(svc.check('https://a.example', 'camera')).toBe('ask'); // late respond stored nothing
    svc.set('https://a.example', 'camera', 'allow');
    await expect(svc.request(null, 'https://a.example', 'camera')).resolves.toBe(true);
    expect(pending).toHaveLength(1); // no new pending entry for stored decision
  });

  it('respond with remember=false resolves but does not store', async () => {
    const { svc, pending } = openService();
    const promise = svc.request(null, 'https://b.example', 'microphone');
    svc.respond(pending[0]!.id, 'allow', false);
    await expect(promise).resolves.toBe(true);
    expect(svc.check('https://b.example', 'microphone')).toBe('ask');
  });
});
