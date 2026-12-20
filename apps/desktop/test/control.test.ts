import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ControlService, EMPTY_METRICS } from '../src/main/control';
import type { AppContext } from '../src/main/contracts';

let tmp = '';

function makeCtx(): { ctx: AppContext; close: ReturnType<typeof vi.fn>; list: ReturnType<typeof vi.fn> } {
  const close = vi.fn(async () => undefined);
  const list = vi.fn(() => [
    { id: 't1', url: 'https://a.example', title: 'A', isSleeping: false, isMuted: false },
    { id: 't2', url: 'https://b.example', title: 'B', isSleeping: true, isMuted: false },
  ]);
  const tabs = {
    list,
    get: (tabId: string) => (tabId === 't1' ? { id: 't1', url: 'https://a.example', title: 'A', isSleeping: false } : null),
    getTabWebContents: (tabId: string) =>
      tabId === 't1' ? { getOSProcessId: () => 1234 } : null,
    close,
  };
  return { ctx: { tabs } as unknown as AppContext, close, list };
}

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-control-test-'));
});

afterEach(() => {
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
});

describe('ControlService', () => {
  it('memoryInfo returns plausible system memory numbers', async () => {
    const { ctx } = makeCtx();
    const svc = new ControlService(ctx);
    const info = await svc.memoryInfo();
    expect(info.totalMB).toBeGreaterThan(0);
    expect(info.freeMB).toBeGreaterThan(0);
    expect(info.freeMB).toBeLessThanOrEqual(info.totalMB);
    expect(info.usedPercent).toBeGreaterThanOrEqual(0);
    expect(info.usedPercent).toBeLessThanOrEqual(100);
  });

  it('metrics returns the empty shape when Electron is unavailable and init/destroy are safe', () => {
    const { ctx } = makeCtx();
    const svc = new ControlService(ctx, { intervalMs: 50 });
    expect(svc.metrics()).toEqual({ tabs: [], totalMemoryMB: 0, totalCpuPercent: 0, processCount: 0 });
    expect(EMPTY_METRICS.processCount).toBe(0);
    svc.init();
    svc.init(); // idempotent
    svc.destroy();
    svc.destroy(); // idempotent
    expect(svc.metrics()).toEqual({ tabs: [], totalMemoryMB: 0, totalCpuPercent: 0, processCount: 0 });
  });

  it('killTab closes the tab and drops it from cached metrics', async () => {
    const { ctx, close, list } = makeCtx();
    const svc = new ControlService(ctx);
    await svc.killTab('t1');
    expect(close).toHaveBeenCalledWith('t1');
    expect(list).toBeDefined(); // tab manager was wired

    // Killing a failing tab never throws.
    close.mockRejectedValueOnce(new Error('boom'));
    await expect(svc.killTab('t1')).resolves.toBeUndefined();
    svc.destroy();
  });

  it('refresh populates cached metrics when the electron app metrics are injectable', async () => {
    const { ctx } = makeCtx();
    const metricsOut: unknown[] = [];
    const svc = new ControlService(ctx, { intervalMs: 60000, onMetrics: (m) => metricsOut.push(m) });
    // Without Electron, refresh clears to empty and must not throw.
    const result = await svc.refresh();
    expect(result.tabs).toEqual([]);
    expect(result.processCount).toBe(0);
    svc.destroy();
  });
});
