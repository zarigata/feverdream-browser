import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { PermissionService } from '../src/main/permissions';
import type { AppContext } from '../src/main/contracts';

const dirs: string[] = [];
const dbs: Db[] = [];

afterEach(() => {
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
  return new PermissionService({ db, bus: { emit() {} } } as unknown as AppContext);
}

function seededDecisions(seed: number, n: number): Array<[string, string, boolean]> {
  let state = seed >>> 0;
  const origins = ['https://a.example', 'https://b.example', 'https://c.example'];
  const perms = ['camera', 'microphone', 'geolocation', 'notifications'];
  const out: Array<[string, string, boolean]> = [];
  for (let i = 0; i < n; i++) {
    state = (state * 1664525 + 1013904223) >>> 0;
    const origin = origins[Math.floor((state / 0x100000000) * origins.length)]!;
    state = (state * 1664525 + 1013904223) >>> 0;
    const permission = perms[Math.floor((state / 0x100000000) * perms.length)]!;
    state = (state * 1664525 + 1013904223) >>> 0;
    out.push([origin, permission, (state / 0x100000000) > 0.5]);
  }
  return out;
}

describe('PermissionService seeded decision sequences', () => {
  it('prompt-then-respond with remember converges with direct set()', async () => {
    // Dedupe by (origin, permission) (last wins) — a stored decision
    // short-circuits the prompt, so each key must be prompted only once.
    const byKey = new Map<string, Map<string, boolean>>();
    for (const [origin, permission, allow] of seededDecisions(181, 8)) {
      if (!byKey.has(origin)) byKey.set(origin, new Map());
      byKey.get(origin)!.set(permission, allow);
    }
    const decisions: Array<[string, string, boolean]> = [];
    for (const [origin, perms] of byKey) {
      for (const [permission, allow] of perms) decisions.push([origin, permission, allow]);
    }
    const viaSet = openService();
    for (const [origin, permission, allow] of decisions) {
      viaSet.set(origin, permission, allow ? 'allow' : 'deny');
    }
    const captured: Array<{ id: string; resolve: (allow: boolean) => void }> = [];
    const db2 = new Db(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-perm-')), 'test.db'));
    dbs.push(db2);
    const promptSvc = new PermissionService(
      { db: db2, bus: { emit() {} } } as unknown as AppContext,
      { onPending: (_req, resolve) => captured.push({ id: _req.id, resolve }) },
    );
    for (const [origin, permission, allow] of decisions) {
      captured.length = 0;
      const p = promptSvc.request(null, origin, permission);
      expect(captured).toHaveLength(1);
      promptSvc.respond(captured[0]!.id, allow ? 'allow' : 'deny', true);
      expect(await p).toBe(allow);
    }
    // Timestamps differ by a few ms between the two write paths; compare decisions.
    const strip = (rows: ReturnType<typeof promptSvc.list>) =>
      rows.map(({ origin, permission, decision }) => ({ origin, permission, decision }));
    expect(strip(promptSvc.list())).toEqual(strip(viaSet.list()));
  });

  it('respond with remember=false does not persist; next request prompts again', async () => {
    const captured: Array<{ id: string; resolve: (allow: boolean) => void }> = [];
    const svc = openService();
    (svc as unknown as { handlers: Set<(req: unknown, resolve: (allow: boolean) => void) => void> }).handlers
      .add((req, resolve) => captured.push({ id: (req as { id: string }).id, resolve }));
    const p1 = svc.request(null, 'https://x.example', 'camera');
    svc.respond(captured[0]!.id, 'allow', false);
    expect(await p1).toBe(true);
    expect(svc.check('https://x.example', 'camera')).toBe('ask');
    captured.length = 0;
    const p2 = svc.request(null, 'https://x.example', 'camera');
    expect(captured).toHaveLength(1);
    svc.respond(captured[0]!.id, 'deny', true);
    expect(await p2).toBe(false);
    expect(svc.check('https://x.example', 'camera')).toBe('deny');
    // Stored deny short-circuits without a prompt.
    expect(await svc.request(null, 'https://x.example', 'camera')).toBe(false);
  });

  it('duplicate respond on the same id is a no-op (settle-once)', async () => {
    const captured: Array<{ id: string; resolve: (allow: boolean) => void }> = [];
    const svc = openService();
    (svc as unknown as { handlers: Set<(req: unknown, resolve: (allow: boolean) => void) => void> }).handlers
      .add((req, resolve) => captured.push({ id: (req as { id: string }).id, resolve }));
    const p = svc.request(null, 'https://y.example', 'microphone');
    svc.respond(captured[0]!.id, 'allow', true);
    svc.respond(captured[0]!.id, 'deny', true);
    expect(await p).toBe(true);
    expect(svc.check('https://y.example', 'microphone')).toBe('allow');
    // Unknown id is a no-op.
    svc.respond('no-such-id', 'deny', true);
    expect(svc.list()).toHaveLength(1);
  });

  it('set(ask) clears a stored decision; clear(origin) removes only that origin', () => {
    const svc = openService();
    svc.set('https://a.example', 'camera', 'allow');
    svc.set('https://a.example', 'microphone', 'deny');
    svc.set('https://b.example', 'camera', 'allow');
    svc.set('https://a.example', 'camera', 'ask');
    expect(svc.check('https://a.example', 'camera')).toBe('ask');
    expect(svc.check('https://a.example', 'microphone')).toBe('deny');
    svc.clear('https://a.example');
    expect(svc.list().map((r) => `${r.origin}:${r.permission}`)).toEqual(['https://b.example:camera']);
    svc.clear();
    expect(svc.list()).toEqual([]);
  });
});
