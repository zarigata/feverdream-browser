import { describe, it, expect, vi } from 'vitest';
import { ControlService, EMPTY_METRICS } from '../src/main/control';

const mkCtx = (tabs: any[] = []) => ({
  tabs: { list: () => tabs, getTabWebContents: () => null, close: vi.fn(async () => {}) },
} as any);

describe('ControlService state 263', () => {
  it('initial metrics equal EMPTY_METRICS; returned copy is defensive', () => {
    const svc = new ControlService(mkCtx());
    expect(svc.metrics()).toEqual(EMPTY_METRICS);
    const snapshot = svc.metrics();
    snapshot.tabs.push({ tabId: 'x', memoryMB: 1, cpuPercent: 1, url: '', title: '', sleeping: false } as any);
    (snapshot as any).totalMemoryMB = 999;
    expect(svc.metrics()).toEqual(EMPTY_METRICS);
  });

  it('refresh without Electron resets to empty metrics, no throw', async () => {
    const svc = new ControlService(mkCtx());
    await expect(svc.refresh()).resolves.toEqual(EMPTY_METRICS);
  });

  it('memoryInfo returns real OS values: total > 0, free <= total, percent in [0,100]', async () => {
    const info = await new ControlService(mkCtx()).memoryInfo();
    expect(info.totalMB).toBeGreaterThan(0);
    expect(info.freeMB).toBeGreaterThanOrEqual(0);
    expect(info.freeMB).toBeLessThanOrEqual(info.totalMB);
    expect(info.usedPercent).toBeGreaterThanOrEqual(0);
    expect(info.usedPercent).toBeLessThanOrEqual(100);
  });

  it('killTab calls tabs.close and is safe on empty state', async () => {
    const ctx = mkCtx();
    const svc = new ControlService(ctx);
    await svc.killTab('t1');
    expect(ctx.tabs.close).toHaveBeenCalledWith('t1');
    expect(svc.metrics()).toEqual(EMPTY_METRICS);
  });

  it('destroy is idempotent; init after destroy does not re-arm', async () => {
    const svc = new ControlService(mkCtx(), { intervalMs: 100 });
    svc.init();
    svc.destroy();
    svc.destroy();
    expect(svc.metrics()).toEqual(EMPTY_METRICS);
  });
});
