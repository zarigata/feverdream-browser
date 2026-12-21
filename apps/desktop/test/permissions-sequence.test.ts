import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { PermissionService } from '../src/main/permissions';

function makeSvc() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-permseq-'));
  const db = new Db(path.join(dir, 'test.db'));
  const svc = new PermissionService({ db, bus: { emit() {}, on() {} } } as unknown as ConstructorParameters<typeof PermissionService>[0]);
  return { db, svc };
}

describe('PermissionService respond sequence', () => {
  it('double respond: first decision wins, second is ignored', async () => {
    const { db, svc } = makeSvc();
    let capturedId = '';
    svc.onPending((req) => { capturedId = req.id; });
    const p = svc.request('tab1', 'https://example.com', 'camera');
    await Promise.resolve();
    expect(capturedId).toBeTruthy();
    svc.respond(capturedId, 'allow', true);
    svc.respond(capturedId, 'deny', true);
    await expect(p).resolves.toBe(true);
    expect(svc.check('https://example.com', 'camera')).toBe('allow');
    db.close();
  });
  it('respond with remember=false does not persist', async () => {
    const { db, svc } = makeSvc();
    let capturedId = '';
    svc.onPending((req) => { capturedId = req.id; });
    const p = svc.request(null, 'https://example.com', 'microphone');
    await Promise.resolve();
    svc.respond(capturedId, 'allow', false);
    await expect(p).resolves.toBe(true);
    expect(svc.check('https://example.com', 'microphone')).toBe('ask');
    db.close();
  });
  it('stored deny short-circuits without prompting', async () => {
    const { db, svc } = makeSvc();
    svc.set('https://example.com', 'camera', 'deny');
    await expect(svc.request(null, 'https://example.com', 'camera')).resolves.toBe(false);
    db.close();
  });
});
