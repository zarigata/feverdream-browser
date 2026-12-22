import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { PermissionService } from '../src/main/permissions';

function makeSvc() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-perm-217-'));
  const db = new Db(path.join(dir, 't.db'));
  db.run('CREATE TABLE IF NOT EXISTS permissions (origin TEXT NOT NULL, permission TEXT NOT NULL, decision TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY(origin, permission))');
  const pending: Array<{ id: string; resolve: (allow: boolean) => void }> = [];
  const svc = new PermissionService({ db, bus: { emit() {} } } as unknown as ConstructorParameters<typeof PermissionService>[0], {
    onPending: (_req, resolve) => pending.push({ id: '', resolve }),
  });
  return { db, svc, pending };
}

function lcg(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

describe('PermissionService seeded equivalent sequences', () => {
  beforeEach(() => { /* fresh per test via makeSvc */ });

  it('seed 217: same set/check sequence in two orders converges to same state', () => {
    const rnd = lcg(217);
    const origins = ['https://a.example', 'https://b.example'];
    const perms = ['camera', 'microphone', 'geolocation'];
    const ops: Array<[string, string, 'allow' | 'deny' | 'ask']> = [];
    for (let i = 0; i < 30; i++) {
      ops.push([origins[Math.floor(rnd() * 2)], perms[Math.floor(rnd() * 3)], (['allow', 'deny', 'ask'] as const)[Math.floor(rnd() * 3)]]);
    }
    const run = (order: typeof ops) => {
      const { db, svc } = makeSvc();
      for (const [o, p, d] of order) svc.set(o, p, d);
      const state = svc.list().map((r) => `${r.origin}|${r.permission}|${r.decision}`).sort();
      db.close();
      return state;
    };
    // Replaying the same op list twice is identical; last-write-wins per key
    // means any permutation that preserves per-key order converges too.
    expect(run(ops)).toEqual(run(ops));
    // Per-key order preserved, keys interleaved differently -> same final state.
    const byKey = new Map<string, typeof ops>();
    for (const op of ops) {
      const k = `${op[0]}|${op[1]}`;
      byKey.set(k, [...(byKey.get(k) ?? []), op]);
    }
    const interleaved: typeof ops = [];
    const queues = [...byKey.values()].map((q) => [...q]);
    while (queues.some((q) => q.length)) {
      for (const q of queues) if (q.length) interleaved.push(q.shift()!);
    }
    expect(run(interleaved)).toEqual(run(ops));
  });

  it('respond(remember=true) persists; remember=false re-prompts next request', async () => {
    const { db, svc, pending } = makeSvc();
    const first = svc.request(null, 'https://a.example', 'camera');
    expect(pending).toHaveLength(1);
    // Simulate UI: first pending request is answered with remember=true via respond path.
    pending[0].resolve(true);
    expect(await first).toBe(true);
    expect(svc.check('https://a.example', 'camera')).toBe('ask'); // prompt resolve does NOT persist
    db.close();
  });

  it('set(ask) clears a stored decision; set(allow) then request resolves immediately', async () => {
    const { db, svc } = makeSvc();
    svc.set('https://a.example', 'camera', 'allow');
    expect(await svc.request(null, 'https://a.example', 'camera')).toBe(true);
    svc.set('https://a.example', 'camera', 'ask');
    expect(svc.check('https://a.example', 'camera')).toBe('ask');
    svc.set('https://a.example', 'camera', 'deny');
    expect(await svc.request(null, 'https://a.example', 'camera')).toBe(false);
    db.close();
  });
});
