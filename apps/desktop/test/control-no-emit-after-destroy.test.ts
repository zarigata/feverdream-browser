import { describe, it, expect, vi } from 'vitest';
vi.mock('electron', () => ({
  app: { getAppMetrics: () => [{ pid: 11, type: 'Tab', cpu: { percentCPUUsage: 5 }, memory: { workingSetSize: 2048 } }] },
}));
import { ControlService } from '../src/main/control';

function mk() {
  let tabs = [{ id: 'a', url: 'https://a', title: 'A' }, { id: 'b', url: 'https://b', title: 'B' }];
  let release = () => {};
  const ctx: any = {
    tabs: {
      list: () => tabs,
      getTabWebContents: () => ({ getOSProcessId: () => 11 }),
      close: (id: string) => new Promise<void>((r) => { release = () => { tabs = tabs.filter((t) => t.id !== id); r(); }; }),
    },
  };
  return { ctx, release: () => release() };
}

describe('ControlService destroy/kill sequences (variation 84)', () => {
  it('destroy while a refresh is in flight: no onMetrics after destroy', async () => {
    const onMetrics = vi.fn();
    const svc = new ControlService(mk().ctx, { onMetrics });
    const p = svc.refresh();
    svc.destroy();
    await p;
    expect(onMetrics).not.toHaveBeenCalled();
  });

  it('init then destroy before the first collection lands: silent, and init stays disarmed', async () => {
    const onMetrics = vi.fn();
    const svc = new ControlService(mk().ctx, { onMetrics, intervalMs: 100 });
    svc.init();
    svc.destroy();
    svc.init();
    await new Promise((r) => setTimeout(r, 250));
    expect(onMetrics).not.toHaveBeenCalled();
  });

  it('a live service still emits (control)', async () => {
    const onMetrics = vi.fn();
    await new ControlService(mk().ctx, { onMetrics }).refresh();
    expect(onMetrics).toHaveBeenCalledTimes(1);
  });

  it('killed tab never reappears whichever side of a refresh the close lands on', async () => {
    for (const order of ['kill-then-refresh', 'refresh-then-kill', 'refresh-around-close'] as const) {
      const { ctx, release } = mk();
      const svc = new ControlService(ctx);
      if (order === 'kill-then-refresh') { const k = svc.killTab('a'); await svc.refresh(); release(); await k; }
      if (order === 'refresh-then-kill') { const r = svc.refresh(); const k = svc.killTab('a'); release(); await k; await r; }
      if (order === 'refresh-around-close') { await svc.refresh(); const k = svc.killTab('a'); const r = svc.refresh(); release(); await Promise.all([k, r]); }
      expect(svc.metrics().tabs.map((t) => t.tabId), order).toEqual(['b']);
    }
  });

  it('repeated and unknown kills leave the totals untouched', async () => {
    const { ctx, release } = mk();
    const svc = new ControlService(ctx);
    await svc.refresh();
    for (const id of ['b', 'b', 'zz']) { const k = svc.killTab(id); release(); await k; }
    const m = svc.metrics();
    expect(m.tabs.map((t) => t.tabId)).toEqual(['a']);
    expect([m.totalMemoryMB, m.processCount]).toEqual([2, 1]);
  });
});
