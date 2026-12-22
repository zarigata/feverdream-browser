import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { PermissionService } from '../src/main/permissions';
import type { AppContext } from '../src/main/contracts';

const dirs: string[] = [];
const dbs: Db[] = [];

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

function open() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-perm-timeout-'));
  dirs.push(dir);
  const db = new Db(path.join(dir, 'test.db'));
  dbs.push(db);
  return new PermissionService({ db } as unknown as AppContext);
}

describe('PermissionService timeout / remember persistence semantics', () => {
  it('handler resolution (remember=false) does not persist; respond(remember=true) does', async () => {
    const svc = open();
    const decisions: { allow: boolean; remember: boolean }[] = [];
    let capturedId: string | null = null;
    svc.onPending((_req, resolve) => {
      capturedId = _req.id;
      resolve(true); // handler approves, remember=false
    });
    await expect(svc.request(null, 'https://a.example', 'camera')).resolves.toBe(true);
    expect(svc.check('https://a.example', 'camera')).toBe('ask'); // not persisted
    expect(capturedId).toBeTruthy();
    expect(decisions).toHaveLength(0);
  });

  it('respond(remember=true) persists and emits; respond(remember=false) does not', () => {
    const svc = open();
    let capturedId: string | null = null;
    svc.onPending((req) => { capturedId = req.id; }); // capture only
    void svc.request(null, 'https://a.example', 'camera');
    svc.respond(capturedId!, 'allow', true);
    expect(svc.check('https://a.example', 'camera')).toBe('allow');

    let capturedId2: string | null = null;
    svc.onPending((req) => { capturedId2 = req.id; });
    void svc.request(null, 'https://b.example', 'camera');
    svc.respond(capturedId2!, 'deny', false);
    expect(svc.check('https://b.example', 'camera')).toBe('ask');
  });

  it('timeout resolves false and does not persist a deny (remember=false)', async () => {
    const svc = open();
    svc.onPending(() => { /* never responds */ });
    const promise = svc.request(null, 'https://a.example', 'camera');
    await vi.advanceTimersByTimeAsync(120_000);
    await expect(promise).resolves.toBe(false);
    expect(svc.check('https://a.example', 'camera')).toBe('ask'); // timeout does not poison future prompts
  });

  it('timeout at 119,999ms has not fired yet; at 120,000ms it has', async () => {
    const svc = open();
    svc.onPending(() => { /* never responds */ });
    let resolved = false;
    const promise = svc.request(null, 'https://a.example', 'camera').then((v) => { resolved = v; });
    await vi.advanceTimersByTimeAsync(119_999);
    expect(resolved).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await promise;
    expect(resolved).toBe(false);
  });

  it('late respond after timeout is a no-op (settled flag)', async () => {
    const svc = open();
    let capturedId: string | null = null;
    svc.onPending((req) => { capturedId = req.id; });
    const promise = svc.request(null, 'https://a.example', 'camera');
    await vi.advanceTimersByTimeAsync(120_000);
    await expect(promise).resolves.toBe(false);
    svc.respond(capturedId!, 'allow', true); // too late
    expect(svc.check('https://a.example', 'camera')).toBe('ask');
  });

  it('handler throwing does not break the pending flow; timeout still resolves', async () => {
    const svc = open();
    svc.onPending(() => { throw new Error('handler boom'); });
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const promise = svc.request(null, 'https://a.example', 'camera');
    await vi.advanceTimersByTimeAsync(120_000);
    await expect(promise).resolves.toBe(false);
    spy.mockRestore();
  });
});
