import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { createPendingRegistry } from '../src/main/permissions-pending';

describe('pending permission registry timeout boundary', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  it('respond at TTL-1ms honored; at TTL+1ms expired and ignored', async () => {
    const reg = createPendingRegistry();
    const early = reg.request('early', 1000, () => {});
    await vi.advanceTimersByTimeAsync(999);
    reg.respond('early', 'allow', false);
    expect(await early).toBe(true);
    const late = reg.request('late', 1000, () => {});
    await vi.advanceTimersByTimeAsync(1001);
    reg.respond('late', 'allow', false); // too late
    expect(await late).toBe(false);
    expect(reg.size()).toBe(0);
  });
});

describe('pending permission registry sequences', () => {
  it('deny then retry allow: second request resolves independently, remember persisted', async () => {
    const reg = createPendingRegistry();
    const remembered: string[] = [];
    const first = reg.request('r1', 1000, (d) => remembered.push(`r1:${d}`));
    reg.respond('r1', 'deny', false);
    expect(await first).toBe(false);
    expect(reg.size()).toBe(0);
    const second = reg.request('r2', 1000, (d) => remembered.push(`r2:${d}`));
    reg.respond('r2', 'allow', true);
    expect(await second).toBe(true);
    expect(remembered).toEqual(['r2:allow']);
  });
  it('double respond resolves once; unknown id is a no-op', async () => {
    const reg = createPendingRegistry();
    const p = reg.request('x', 1000, () => {});
    reg.respond('x', 'allow', false);
    reg.respond('x', 'deny', false);
    reg.respond('nope', 'allow', true);
    expect(await p).toBe(true);
    expect(reg.size()).toBe(0);
  });
  it('out-of-order responses resolve each request with its own decision', async () => {
    const reg = createPendingRegistry();
    const a = reg.request('a', 1000, () => {});
    const b = reg.request('b', 1000, () => {});
    reg.respond('b', 'deny', false);
    reg.respond('a', 'allow', false);
    expect(await Promise.all([a, b])).toEqual([true, false]);
  });
  it('timeout resolves false and cleans up', async () => {
    const reg = createPendingRegistry();
    expect(await reg.request('t', 5, () => {})).toBe(false);
    expect(reg.size()).toBe(0);
  });
});
