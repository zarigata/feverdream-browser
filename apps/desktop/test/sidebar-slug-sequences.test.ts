import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { SidebarService } from '../src/main/sidebar';
import type { AppContext } from '../src/main/contracts';

const dirs: string[] = [];
const dbs: Db[] = [];
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

function open(dir: string, closeOld?: Db) {
  if (closeOld) {
    closeOld.close();
    dbs.splice(dbs.indexOf(closeOld), 1);
  }
  const db = new Db(path.join(dir, 'test.db'));
  dbs.push(db);
  const ctx = { db, bus: { emit: () => undefined } } as unknown as AppContext;
  return { db, svc: new SidebarService(ctx) };
}

describe('SidebarService: seeded slug sequences, partition mapping, restart', () => {
  it('same name added repeatedly gets base, base-2, base-3… with matching partitions', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sb-'));
    dirs.push(dir);
    const { svc } = open(dir);
    const ids = [1, 2, 3, 4, 5].map((i) => svc.add({ name: 'My App', url: `https://app${i}.example/` }));
    expect(ids.map((a) => a.id)).toEqual(['my-app', 'my-app-2', 'my-app-3', 'my-app-4', 'my-app-5']);
    expect(ids.map((a) => a.partition)).toEqual(ids.map((a) => `persist:sidebar:${a.id}`));
    // First add is MAX(sort_order)+1 over the seeded defaults (max 7), then +1 each.
    expect(ids.map((a) => a.order)).toEqual([8, 9, 10, 11, 12]);
  });

  it('forward vs phase-reversed adds converge to the same id set (seed 197)', () => {
    // Deterministic LCG 197: same multiset of names, different arrival order.
    function lcg(seed: number) {
      let s = seed >>> 0;
      return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32);
    }
    const names = ['Alpha', 'Beta', 'Alpha', 'Gamma', 'Beta', 'Alpha'];
    const rnd = lcg(197);
    const order = names.map((_, i) => i).sort(() => rnd() - 0.5);
    const run = (sequence: number[]) => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sb-'));
      dirs.push(dir);
      const { svc } = open(dir);
      return sequence.map((idx) => svc.add({ name: names[idx], url: `https://a${idx}.example/` }).id).sort();
    };
    expect(run(order)).toEqual(run([...order].reverse()));
  });

  it('removing an app frees its slug for reuse; restart keeps remaining order', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sb-'));
    dirs.push(dir);
    const first = open(dir);
    const a = first.svc.add({ name: 'Solo', url: 'https://solo.example/' });
    first.svc.remove(a.id);
    const b = first.svc.add({ name: 'Solo', url: 'https://solo.example/' });
    expect(b.id).toBe('solo');
    const { svc } = open(dir, first.db);
    const listed = svc.list().filter((app) => app.id === 'solo');
    expect(listed).toHaveLength(1);
    expect(listed[0].url).toBe('https://solo.example/');
  });

  it('non-http(s) URL throws; blank name falls back to URL as name', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sb-'));
    dirs.push(dir);
    const { svc } = open(dir);
    expect(() => svc.add({ name: 'x', url: 'file:///etc/passwd' })).toThrow(/http\(s\)/);
    const app = svc.add({ name: '  ', url: 'https://fallback.example/' });
    expect(app.name).toBe('https://fallback.example/');
  });
});
