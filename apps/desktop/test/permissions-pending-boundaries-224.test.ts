import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createPendingRegistry } from '../src/main/permissions-pending';

describe('PendingRegistry', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('timeout boundaries: 0 and 1ms fire; 1000ms not at 999, fires at 1000', async () => {
    const r = createPendingRegistry();
    let v0: boolean | undefined; let v1: boolean | undefined; let v: boolean | undefined;
    void r.request('zero', 0, () => {}).then((x) => (v0 = x));
    void r.request('one', 1, () => {}).then((x) => (v1 = x));
    void r.request('thousand', 1000, () => {}).then((x) => (v = x));
    await vi.advanceTimersByTimeAsync(0);
    expect(v0).toBe(false);
    expect(r.size()).toBe(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(v1).toBe(false);
    await vi.advanceTimersByTimeAsync(998);
    expect(v).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(v).toBe(false);
    expect(r.size()).toBe(0);
  });

  it('respond resolves once; second respond and unknown id are no-ops', async () => {
    const r = createPendingRegistry();
    let remembered: string[] = [];
    const p = r.request('a', 10_000, (d) => remembered.push(d));
    r.respond('a', 'allow', true);
    r.respond('a', 'deny', true);
    r.respond('ghost', 'allow', true);
    await expect(p).resolves.toBe(true);
    expect(remembered).toEqual(['allow']);
    expect(r.size()).toBe(0);
  });

  it('respond before timeout clears timer; deny+remember persists deny', async () => {
    const r = createPendingRegistry();
    let remembered: string[] = [];
    const p = r.request('b', 500, (d) => remembered.push(d));
    r.respond('b', 'deny', true);
    await vi.advanceTimersByTimeAsync(1000);
    await expect(p).resolves.toBe(false);
    expect(remembered).toEqual(['deny']);
    expect(r.size()).toBe(0);
  });

  it('remember=false does not call onRemember; duplicate id replaces old resolver', async () => {
    const r = createPendingRegistry();
    let calls = 0;
    const first = r.request('dup', 10_000, () => calls++);
    const second = r.request('dup', 10_000, () => calls++);
    expect(r.size()).toBe(1);
    r.respond('dup', 'allow', false);
    await expect(second).resolves.toBe(true);
    expect(calls).toBe(0);
    expect(r.size()).toBe(0); // replaced first promise never settles (documented gap)
  });
});
