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

function open(dir?: string) {
  const d = dir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'fd-perm-'));
  dirs.push(d);
  const db = new Db(path.join(d, 'test.db'));
  dbs.push(db);
  const prompts: { id: string; resolve: (allow: boolean) => void }[] = [];
  const svc = new PermissionService({ db, bus: undefined } as unknown as AppContext, {
    onPending: (req, resolve) => prompts.push({ id: req.id, resolve }),
  });
  return { dir: d, db, svc, prompts };
}

describe('PermissionService: remember persists, non-remember does not, restart keeps decisions', () => {
  it('respond(allow, remember=true) persists; request() then resolves immediately', async () => {
    const { svc, prompts } = open();
    const p = svc.request('t1', 'https://a.example', 'microphone');
    expect(prompts).toHaveLength(1);
    svc.respond(prompts[0].id, 'allow', true);
    await expect(p).resolves.toBe(true);
    expect(svc.check('https://a.example', 'microphone')).toBe('allow');
    await expect(svc.request('t1', 'https://a.example', 'microphone')).resolves.toBe(true);
    expect(prompts).toHaveLength(1); // no second prompt
  });

  it('respond(deny, remember=false) resolves but stores nothing — next request re-prompts', async () => {
    const { svc, prompts } = open();
    const p = svc.request('t1', 'https://b.example', 'camera');
    svc.respond(prompts[0].id, 'deny', false);
    await expect(p).resolves.toBe(false);
    expect(svc.check('https://b.example', 'camera')).toBe('ask');
    const p2 = svc.request('t1', 'https://b.example', 'camera');
    expect(prompts).toHaveLength(2);
    prompts[1].resolve(true);
    await expect(p2).resolves.toBe(true);
    expect(svc.check('https://b.example', 'camera')).toBe('ask'); // handler path does not remember
  });

  it('stored decisions survive restart; set(ask) clears; clear(origin) scopes', async () => {
    const { dir, svc } = open();
    svc.set('https://keep.example', 'geolocation', 'deny');
    svc.set('https://other.example', 'geolocation', 'allow');
    const db2 = new Db(path.join(dir, 'test.db'));
    dbs.push(db2);
    const svc2 = new PermissionService({ db: db2, bus: undefined } as unknown as AppContext);
    expect(svc2.check('https://keep.example', 'geolocation')).toBe('deny');
    svc2.set('https://keep.example', 'geolocation', 'ask');
    expect(svc2.check('https://keep.example', 'geolocation')).toBe('ask');
    svc2.clear('https://other.example');
    expect(svc2.check('https://other.example', 'geolocation')).toBe('ask');
    expect(svc2.list()).toHaveLength(0);
  });

  it('duplicate respond is settle-once (first decision wins)', async () => {
    const { svc, prompts } = open();
    const p = svc.request('t1', 'https://dup.example', 'notifications');
    svc.respond(prompts[0].id, 'allow', true);
    svc.respond(prompts[0].id, 'deny', true);
    await expect(p).resolves.toBe(true);
    expect(svc.check('https://dup.example', 'notifications')).toBe('allow');
  });
});
