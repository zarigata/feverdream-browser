import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { PermissionService } from '../src/main/permissions';

let db: Db;
const mk = () => new PermissionService({ db } as any);
const setup = () => {
  db = new Db(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-perm250-')), 't.db'));
  db.run('CREATE TABLE IF NOT EXISTS permissions (origin TEXT NOT NULL, permission TEXT NOT NULL, decision TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (origin, permission))');
};
beforeEach(setup);
afterEach(() => db.close());

describe('PermissionService corrupt/restart 250', () => {
  it('set → restart preserves decision; ask deletes and survives restart as ask', () => {
    mk().set('https://a.example', 'camera', 'allow');
    expect(mk().check('https://a.example', 'camera')).toBe('allow');
    mk().set('https://a.example', 'camera', 'ask');
    expect(mk().check('https://a.example', 'camera')).toBe('ask');
    expect(mk().list()).toHaveLength(0);
  });

  it('corrupt decision row returned verbatim (no crash) — check passes through stored value', () => {
    db.run("INSERT INTO permissions VALUES ('https://bad.example', 'mic', 'maybe', 1)");
    // Service trusts stored decision; probe documents current behavior.
    expect(() => mk().check('https://bad.example', 'mic')).not.toThrow();
    expect(mk().list()[0].decision).toBe('maybe');
  });

  it('request short-circuits on stored allow/deny without pending handler', async () => {
    mk().set('https://ok.example', 'mic', 'allow');
    mk().set('https://no.example', 'mic', 'deny');
    await expect(mk().request('t1', 'https://ok.example', 'mic')).resolves.toBe(true);
    await expect(mk().request('t1', 'https://no.example', 'mic')).resolves.toBe(false);
  });

  it('remember=true via respond persists across restart; remember=false does not', async () => {
    const svc = mk();
    let captured: any = null;
    svc.onPending((req, resolve) => { captured = { req, resolve }; });
    const p1 = svc.request('t1', 'https://r.example', 'mic');
    expect(captured.req.origin).toBe('https://r.example');
    captured.resolve(true);
    await expect(p1).resolves.toBe(true);
    expect(mk().check('https://r.example', 'mic')).toBe('ask'); // resolveOnce does not remember

    const p2 = svc.request('t1', 'https://r.example', 'mic');
    svc.respond(captured.req.id, 'deny', true);
    await expect(p2).resolves.toBe(false);
    expect(mk().check('https://r.example', 'mic')).toBe('deny');
  });

  it('clear(origin) scoped; clear() wipes all', () => {
    const svc = mk();
    svc.set('https://a.example', 'mic', 'allow');
    svc.set('https://a.example', 'camera', 'deny');
    svc.set('https://b.example', 'mic', 'allow');
    svc.clear('https://a.example');
    expect(svc.list()).toHaveLength(1);
    expect(svc.list()[0].origin).toBe('https://b.example');
    svc.clear();
    expect(svc.list()).toHaveLength(0);
  });
});
