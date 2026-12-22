// Resource control: per-tab process metrics (memory/CPU) collected from
// Electron's app.getAppMetrics(), plus system memory info. Electron is loaded
// lazily inside async collection paths; metrics() is synchronous over the last
// collected snapshot so it is safe to call from anywhere.
import os from 'node:os';
import type { AppContext, ControlServiceContract } from './contracts';

export type ControlMetrics = ReturnType<ControlServiceContract['metrics']>;

export interface ControlServiceOptions {
  onMetrics?: (metrics: ControlMetrics) => void;
  /** Collection interval in ms (default 2000). */
  intervalMs?: number;
}

interface CachedElectron {
  app?: {
    getAppMetrics: () => {
      pid: number;
      type: string;
      cpu?: { percentCPUUsage?: number };
      memory?: { workingSetSize?: number };
    }[];
  };
}

export const EMPTY_METRICS: ControlMetrics = {
  tabs: [],
  totalMemoryMB: 0,
  totalCpuPercent: 0,
  processCount: 0,
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export class ControlService implements ControlServiceContract {
  private readonly ctx: AppContext;
  private readonly onMetrics?: (metrics: ControlMetrics) => void;
  private readonly intervalMs: number;

  private timer: NodeJS.Timeout | null = null;
  private last: ControlMetrics = { ...EMPTY_METRICS, tabs: [] };
  private collecting = false;
  private destroyed = false;

  constructor(ctx: AppContext, opts: ControlServiceOptions = {}) {
    this.ctx = ctx;
    this.onMetrics = opts.onMetrics;
    this.intervalMs = typeof opts.intervalMs === 'number' && opts.intervalMs >= 100 ? opts.intervalMs : 2000;
  }

  init(): void {
    if (this.timer || this.destroyed) return;
    // Initial collection (async, best-effort) then a fixed interval.
    void this.collect();
    this.timer = setInterval(() => {
      void this.collect();
    }, this.intervalMs);
    this.timer.unref?.();
  }

  destroy(): void {
    this.destroyed = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private async loadElectron(): Promise<CachedElectron | null> {
    try {
      const mod = (await import('electron')) as unknown as CachedElectron;
      return mod?.app && typeof mod.app.getAppMetrics === 'function' ? mod : null;
    } catch {
      return null;
    }
  }

  private buildMetrics(
    procMetrics: {
      pid: number;
      type: string;
      cpu?: { percentCPUUsage?: number };
      memory?: { workingSetSize?: number };
    }[],
    tabInfos: { tabId: string; url: string; title: string; sleeping: boolean; pid: number | null }[],
  ): ControlMetrics {
    const byPid = new Map<number, { memoryMB: number; cpuPercent: number }>();
    let totalMemoryMB = 0;
    let totalCpuPercent = 0;

    for (const proc of procMetrics) {
      const memoryMB = Math.max(0, Number(proc.memory?.workingSetSize ?? 0) / 1024);
      const cpuPercent = Math.max(0, Number(proc.cpu?.percentCPUUsage ?? 0));
      byPid.set(proc.pid, { memoryMB, cpuPercent });
      totalMemoryMB += memoryMB;
      totalCpuPercent += cpuPercent;
    }

    const tabs = tabInfos.map((tab) => {
      const match = tab.pid != null ? byPid.get(tab.pid) : undefined;
      return {
        tabId: tab.tabId,
        memoryMB: round2(match?.memoryMB ?? 0),
        cpuPercent: round2(match?.cpuPercent ?? 0),
        url: tab.url,
        title: tab.title,
        sleeping: tab.sleeping,
      };
    });

    return {
      tabs,
      totalMemoryMB: round2(totalMemoryMB),
      totalCpuPercent: round2(totalCpuPercent),
      processCount: procMetrics.length,
    };
  }

  private collectTabInfos(): { tabId: string; url: string; title: string; sleeping: boolean; pid: number | null }[] {
    const out: { tabId: string; url: string; title: string; sleeping: boolean; pid: number | null }[] = [];
    let tabs: ReturnType<AppContext['tabs']['list']> = [];
    try {
      tabs = this.ctx.tabs?.list?.() ?? [];
    } catch {
      tabs = [];
    }
    for (const tab of tabs) {
      let pid: number | null = null;
      try {
        const wc = this.ctx.tabs.getTabWebContents?.(tab.id) ?? null;
        if (wc && typeof wc.getOSProcessId === 'function') {
          const p = wc.getOSProcessId();
          pid = typeof p === 'number' && p > 0 ? p : null;
        }
      } catch {
        pid = null;
      }
      out.push({
        tabId: tab.id,
        url: tab.url || '',
        title: tab.title || '',
        sleeping: !!tab.isSleeping,
        pid,
      });
    }
    return out;
  }

  /** Collect a fresh snapshot from Electron (async; updates the cached value). */
  async refresh(): Promise<ControlMetrics> {
    if (this.collecting) return this.last;
    this.collecting = true;
    try {
      const electron = await this.loadElectron();
      if (!electron?.app) {
        this.last = { ...EMPTY_METRICS, tabs: [] };
        return this.last;
      }
      const procs = electron.app.getAppMetrics?.() ?? [];
      const metrics = this.buildMetrics(procs, this.collectTabInfos());
      this.last = metrics;
      try {
        if (!this.destroyed) this.onMetrics?.(metrics);
      } catch {
        /* ignore */
      }
      return metrics;
    } catch {
      return this.last;
    } finally {
      this.collecting = false;
    }
  }

  private async collect(): Promise<void> {
    if (this.destroyed) return;
    await this.refresh();
  }

  metrics(): ControlMetrics {
    return { ...this.last, tabs: this.last.tabs.map((t) => ({ ...t })) };
  }

  async killTab(tabId: string): Promise<void> {
    try {
      await this.ctx.tabs.close(tabId);
    } catch {
      /* ignore */
    }
    // Drop the tab from the cached metrics immediately.
    this.last = {
      ...this.last,
      tabs: this.last.tabs.filter((t) => t.tabId !== tabId),
    };
  }

  async memoryInfo(): Promise<{ totalMB: number; freeMB: number; usedPercent: number }> {
    try {
      const total = os.totalmem();
      const free = os.freemem();
      const totalMB = round2(total / (1024 * 1024));
      const freeMB = round2(free / (1024 * 1024));
      const usedPercent = total > 0 ? round2(((total - free) / total) * 100) : 0;
      return { totalMB, freeMB, usedPercent };
    } catch {
      return { totalMB: 0, freeMB: 0, usedPercent: 0 };
    }
  }
}
