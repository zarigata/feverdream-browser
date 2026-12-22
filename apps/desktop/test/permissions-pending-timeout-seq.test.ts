import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createPendingRegistry } from '../src/main/permissions-pending';

describe('PendingRegistry timeout/cancel sequence (fake timers)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('times out at exactly timeoutMs and ignores a late respond', async () => {
    const reg = createPendingRegistry();
    const remember = vi.fn();
    const p = reg.request('r1', 120_000, remember);
    expect(reg.size()).toBe(1);
    vi.advanceTimersByTime(119_999);
    expect(reg.size()).toBe(1);
    vi.advanceTimersByTime(1);
    await expect(p).resolves.toBe(false);
    expect(reg.size()).toBe(0);
    reg.respond('r1', 'allow', true); // late: no-op, no remember
    expect(remember).not.toHaveBeenCalled();
  });

  it('respond before timeout clears the timer and resolves once', async () => {
    const reg = createPendingRegistry();
    const remember = vi.fn();
    const p = reg.request('r2', 1000, remember);
    reg.respond('r2', 'allow', true);
    await expect(p).resolves.toBe(true);
    expect(remember).toHaveBeenCalledWith('allow');
    expect(reg.size()).toBe(0);
    vi.advanceTimersByTime(5000); // timer was cleared: no second settle
    reg.respond('r2', 'deny', true); // second respond: no-op
    expect(remember).toHaveBeenCalledTimes(1);
  });

  it('remember=false does not persist the decision', async () => {
    const reg = createPendingRegistry();
    const remember = vi.fn();
    const p = reg.request('r3', 1000, remember);
    reg.respond('r3', 'deny', false);
    await expect(p).resolves.toBe(false);
    expect(remember).not.toHaveBeenCalled();
  });

  it('duplicate id overwrites the first resolver (first promise only settles on its own timer)', async () => {
    const reg = createPendingRegistry();
    const p1 = reg.request('dup', 1000, vi.fn());
    const p2 = reg.request('dup', 2000, vi.fn());
    expect(reg.size()).toBe(1); // one entry: the second overwrote the first
    reg.respond('dup', 'allow', false);
    await expect(p2).resolves.toBe(true);
    vi.advanceTimersByTime(1000);
    await expect(p1).resolves.toBe(false); // first timer still fires
    expect(reg.size()).toBe(0);
  });

  it('respond to an unknown id is a no-op', () => {
    const reg = createPendingRegistry();
    expect(() => reg.respond('nope', 'allow', true)).not.toThrow();
    expect(reg.size()).toBe(0);
  });
});
