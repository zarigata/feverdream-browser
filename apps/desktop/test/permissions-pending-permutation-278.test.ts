import { describe, it, expect } from 'vitest';
import { createPendingRegistry } from '../src/main/permissions-pending';

describe('pending permission registry 278', () => {
  it('respond allow/deny resolves exactly once; second respond is no-op', async () => {
    const r = createPendingRegistry();
    const remembered: string[] = [];
    const p = r.request('a', 5000, (d) => remembered.push(d));
    expect(r.size()).toBe(1);
    r.respond('a', 'allow', true);
    r.respond('a', 'deny', true); // no-op
    expect(await p).toBe(true);
    expect(remembered).toEqual(['allow']);
    expect(r.size()).toBe(0);
  });

  it('remember=false does not call onRemember', async () => {
    const r = createPendingRegistry();
    let calls = 0;
    const p = r.request('b', 5000, () => calls++);
    r.respond('b', 'deny', false);
    expect(await p).toBe(false);
    expect(calls).toBe(0);
  });

  it('timeout resolves false, clears registry, late respond is no-op', async () => {
    const r = createPendingRegistry();
    const p = r.request('c', 20, () => { throw new Error('must not remember'); });
    expect(await p).toBe(false);
    expect(r.size()).toBe(0);
    r.respond('c', 'allow', true); // no-op, no throw
    expect(r.size()).toBe(0);
  });

  it('respond to unknown id is a no-op; concurrent requests independent', async () => {
    const r = createPendingRegistry();
    r.respond('ghost', 'allow', true);
    const p1 = r.request('x', 5000, () => {});
    const p2 = r.request('y', 5000, () => {});
    expect(r.size()).toBe(2);
    r.respond('y', 'deny', false);
    r.respond('x', 'allow', false);
    expect(await Promise.all([p1, p2])).toEqual([true, false]);
    expect(r.size()).toBe(0);
  });
});
