import { describe, it, expect, vi } from 'vitest';
import { EventBus } from '../src/main/events';

describe('EventBus 279', () => {
  it('emit delivers payload to all handlers in order; unsubscribe removes one', () => {
    const bus = new EventBus();
    const seen: string[] = [];
    const off1 = bus.on('tab:created', (p) => seen.push(`1:${p.tabId}`));
    bus.on('tab:created', (p) => seen.push(`2:${p.tabId}`));
    bus.emit('tab:created', { tabId: 't1', windowId: 'w1' });
    expect(seen).toEqual(['1:t1', '2:t1']);
    off1();
    bus.emit('tab:created', { tabId: 't2', windowId: 'w1' });
    expect(seen).toEqual(['1:t1', '2:t1', '2:t2']);
  });

  it('throwing handler is isolated: other handlers still run, no crash', () => {
    const bus = new EventBus();
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    let ran = false;
    bus.on('tab:closed', () => { throw new Error('boom'); });
    bus.on('tab:closed', () => { ran = true; });
    expect(() => bus.emit('tab:closed', { tabId: 't', windowId: 'w' })).not.toThrow();
    expect(ran).toBe(true);
    expect(errSpy).toHaveBeenCalled();
    errSpy.mockRestore();
  });

  it('emit with no handlers is a no-op; duplicate handler registered once (Set)', () => {
    const bus = new EventBus();
    expect(() => bus.emit('vault:locked', {})).not.toThrow();
    let count = 0;
    const h = () => count++;
    bus.onAny('x', h);
    bus.onAny('x', h);
    bus.emit('x', {} as any);
    expect(count).toBe(1);
  });

  it('unsubscribe twice is safe; handler added during emit is not called until next emit', () => {
    const bus = new EventBus();
    const off = bus.onAny('y', () => {});
    off(); off();
    const calls: string[] = [];
    bus.onAny('z', () => { calls.push('first'); bus.onAny('z', () => calls.push('late')); });
    bus.emit('z', {} as any);
    expect(calls).toEqual(['first']);
    bus.emit('z', {} as any);
    expect(calls).toEqual(['first', 'first', 'late']);
  });
});
