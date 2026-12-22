import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { EventBus } from '../src/main/events';
import { PermissionService } from '../src/main/permissions';
import type { AppContext } from '../src/main/contracts';

const dirs: string[] = [];
let db: Db | undefined;

function openCtx(dir: string) {
  db = new Db(path.join(dir, 'test.db'));
  return { db, bus: new EventBus() } as unknown as AppContext;
}

afterEach(() => {
  vi.useRealTimers();
  db?.close();
  db = undefined;
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

describe('permission stored decisions: restart / upsert / ask-deletes', () => {
  it('default is ask; allow and deny persist across restart', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-perm-'));
    dirs.push(dir);
    const svc = new PermissionService(openCtx(dir));
    expect(svc.check('https://a.example', 'camera')).toBe('ask');
    svc.set('https://a.example', 'camera', 'allow');
    svc.set('https://b.example', 'geolocation', 'deny');
    db!.close();
    const restarted = new PermissionService(openCtx(dir));
    expect(restarted.check('https://a.example', 'camera')).toBe('allow');
    expect(restarted.check('https://b.example', 'geolocation')).toBe('deny');
    expect(restarted.list()).toHaveLength(2);
  });

  it('allow → deny upserts one row; set(ask) deletes the row', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-perm1-'));
    dirs.push(dir);
    const svc = new PermissionService(openCtx(dir));
    svc.set('https://a.example', 'camera', 'allow');
    svc.set('https://a.example', 'camera', 'deny');
    expect(svc.list()).toHaveLength(1);
    expect(svc.check('https://a.example', 'camera')).toBe('deny');
    svc.set('https://a.example', 'camera', 'ask');
    expect(svc.list()).toEqual([]);
    expect(svc.check('https://a.example', 'camera')).toBe('ask');
  });

  it('clear(origin) removes only that origin; clear() removes all', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-perm2-'));
    dirs.push(dir);
    const svc = new PermissionService(openCtx(dir));
    svc.set('https://a.example', 'camera', 'allow');
    svc.set('https://a.example', 'microphone', 'allow');
    svc.set('https://b.example', 'camera', 'deny');
    svc.clear('https://a.example');
    expect(svc.list().map((r) => r.origin)).toEqual(['https://b.example']);
    svc.clear();
    expect(svc.list()).toEqual([]);
  });

  it('request() resolves immediately from stored decision, no prompt', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-perm3-'));
    dirs.push(dir);
    const svc = new PermissionService(openCtx(dir));
    svc.set('https://a.example', 'camera', 'allow');
    svc.set('https://b.example', 'camera', 'deny');
    const handler = vi.fn();
    svc.onPending(handler);
    await expect(svc.request(null, 'https://a.example', 'camera')).resolves.toBe(true);
    await expect(svc.request(null, 'https://b.example', 'camera')).resolves.toBe(false);
    expect(handler).not.toHaveBeenCalled();
  });
});

describe('permission pending requests: respond / timeout', () => {
  it('respond(remember=false) resolves but does not persist', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-perm4-'));
    dirs.push(dir);
    const svc = new PermissionService(openCtx(dir));
    let captured: { id: string; resolve: (allow: boolean) => void } | null = null;
    svc.onPending((req, resolve) => { captured = { id: req.id, resolve }; });
    const promise = svc.request(null, 'https://a.example', 'camera');
    expect(captured).not.toBeNull();
    svc.respond(captured!.id, 'allow', false);
    await expect(promise).resolves.toBe(true);
    expect(svc.check('https://a.example', 'camera')).toBe('ask'); // not remembered
  });

  it('respond(remember=true) resolves and persists', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-perm5-'));
    dirs.push(dir);
    const svc = new PermissionService(openCtx(dir));
    let capturedId = '';
    svc.onPending((req) => { capturedId = req.id; });
    const promise = svc.request(null, 'https://a.example', 'camera');
    svc.respond(capturedId, 'deny', true);
    await expect(promise).resolves.toBe(false);
    expect(svc.check('https://a.example', 'camera')).toBe('deny');
  });

  it('double respond is a no-op (settled guard)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-perm6-'));
    dirs.push(dir);
    const svc = new PermissionService(openCtx(dir));
    let capturedId = '';
    svc.onPending((req) => { capturedId = req.id; });
    const promise = svc.request(null, 'https://a.example', 'camera');
    svc.respond(capturedId, 'allow', true);
    svc.respond(capturedId, 'deny', true); // ignored: already settled
    await expect(promise).resolves.toBe(true);
    expect(svc.check('https://a.example', 'camera')).toBe('allow');
  });

  it('timeout denies without persisting', async () => {
    vi.useFakeTimers();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-perm7-'));
    dirs.push(dir);
    const svc = new PermissionService(openCtx(dir));
    const promise = svc.request(null, 'https://a.example', 'camera');
    await vi.advanceTimersByTimeAsync(120_000);
    await expect(promise).resolves.toBe(false);
    expect(svc.check('https://a.example', 'camera')).toBe('ask');
  });
});
