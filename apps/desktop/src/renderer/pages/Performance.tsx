import { useEffect, useMemo, useState } from 'react';
import { Moon, XCircle, RefreshCw, ArrowUpDown, Snowflake, Sun, Eraser } from 'lucide-react';
import type { Settings, TabState } from '@shared/types';
import { cx, fd, formatBytes } from '../lib/fd';
import { BackForward, InlineToast, useInlineToast } from './shared';

interface TabMetric {
  tabId: string;
  memoryMB: number;
  cpuPercent: number;
  url: string;
  title: string;
  sleeping?: boolean;
}

interface Metrics {
  tabs: TabMetric[];
  totalMemoryMB: number;
  totalCpuPercent: number;
  processCount: number;
}

interface MemoryInfo {
  totalMB: number;
  freeMB: number;
  usedPercent: number;
}

type SortKey = 'memory' | 'cpu' | 'title';

export function PerformancePage() {
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [memory, setMemory] = useState<MemoryInfo | null>(null);
  const [tabs, setTabs] = useState<TabState[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [sortKey, setSortKey] = useState<SortKey>('memory');
  const [history, setHistory] = useState<{ mem: number; cpu: number }[]>([]);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const { toast, show } = useInlineToast();

  const sample = (mm: Metrics) => setHistory((h) => [...h.slice(-59), { mem: mm.totalMemoryMB, cpu: mm.totalCpuPercent }]);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const [m, mem, t, s] = await Promise.all([fd.control.metrics(), fd.control.memoryInfo(), fd.tabs.list(), fd.settings.get()]);
        if (!alive) return;
        const mm = m as Metrics;
        setMetrics(mm);
        setMemory(mem);
        setTabs(t);
        setSettings(s);
        setHistory((h) => [...h.slice(-59), { mem: mm.totalMemoryMB, cpu: mm.totalCpuPercent }]);
      } catch {
        /* ignore */
      }
    };
    void load();
    const off = fd.control.onMetrics((m) => {
      if (!alive) return;
      const mm = m as Metrics;
      setMetrics(mm);
      sample(mm);
    });
    const offTabs = fd.tabs.onStateChanged(() => void fd.tabs.list().then((t) => alive && setTabs(t)).catch(() => undefined));
    const interval = autoRefresh ? setInterval(() => void load(), 3000) : null;
    return () => {
      alive = false;
      off();
      offTabs();
      if (interval) clearInterval(interval);
    };
  }, [autoRefresh]);

  const tabMap = useMemo(() => new Map(tabs.map((t) => [t.id, t])), [tabs]);

  const rows = useMemo(() => {
    const list = [...(metrics?.tabs ?? [])].map((m) => {
      const t = tabMap.get(m.tabId);
      return {
        ...m,
        title: t?.title || m.title || m.url,
        url: t?.url || m.url,
        sleeping: m.sleeping ?? t?.isSleeping ?? false,
        isActive: t?.isActive ?? false,
        windowId: t?.windowId,
      };
    });
    list.sort((a, b) => {
      if (sortKey === 'cpu') return b.cpuPercent - a.cpuPercent;
      if (sortKey === 'title') return a.title.localeCompare(b.title);
      return b.memoryMB - a.memoryMB;
    });
    return list;
  }, [metrics, tabMap, sortKey]);

  const maxMem = Math.max(100, ...history.map((h) => h.mem));
  const maxCpu = Math.max(100, ...history.map((h) => h.cpu));
  const awakeTabs = tabs.filter((t) => !t.isSleeping).length;
  const sleepingTabs = tabs.filter((t) => t.isSleeping).length;

  const update = async (patch: Partial<Settings>) => {
    const s = await fd.settings.set(patch);
    setSettings(s);
  };

  const refreshAll = () =>
    void Promise.all([fd.control.metrics(), fd.control.memoryInfo(), fd.tabs.list()]).then(([m, mem, t]) => {
      setMetrics(m as Metrics);
      setMemory(mem);
      setTabs(t);
    });

  return (
    <div className="page">
      <div className="page-header">
        <div className="row" style={{ gap: 10 }}>
          <BackForward />
          <div>
            <h1 className="page-title">Performance</h1>
            <div className="page-sub">Monitor memory and CPU per tab, sleep inactive tabs and tune resource saving</div>
          </div>
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          <label className="row" style={{ gap: 6, fontSize: 12, cursor: 'pointer' }}>
            <input type="checkbox" checked={autoRefresh} onChange={(e) => setAutoRefresh(e.target.checked)} /> Live refresh
          </label>
          <button className="btn sm" onClick={refreshAll}>
            <RefreshCw size={16} strokeWidth={1.5} /> Refresh
          </button>
          <button
            className="btn sm"
            title="Put inactive tabs to sleep"
            onClick={() => {
              void fd.tabs.sleepAllInactive().then((n) => {
                show(n ? `Put ${n} inactive tab${n === 1 ? '' : 's'} to sleep` : 'No inactive tabs to sleep');
                void fd.tabs.list().then(setTabs);
              });
            }}
          >
            <Snowflake size={16} strokeWidth={1.5} /> Sleep inactive tabs
          </button>
          <button
            className="btn primary sm"
            title="Sleep inactive tabs and report freed browser memory"
            onClick={() => {
              const before = metrics?.totalMemoryMB ?? null;
              void fd.tabs.sleepAllInactive().then(async (n) => {
                await new Promise((r) => setTimeout(r, 350));
                refreshAll();
                const after = (await fd.control.metrics()) as Metrics;
                const freed = before !== null ? before - after.totalMemoryMB : 0;
                show(
                  n
                    ? `Slept ${n} tab${n === 1 ? '' : 's'}${freed > 0 ? `, freed ${freed.toFixed(0)} MB` : ''}`
                    : 'No inactive tabs to sleep',
                );
              });
            }}
          >
            <Eraser size={16} strokeWidth={1.5} /> Free memory
          </button>
        </div>
      </div>

      <div className="stat-row">
        <Stat label="Browser memory" value={`${(metrics?.totalMemoryMB ?? 0).toFixed(0)} MB`} sub={`${metrics?.processCount ?? 0} processes`} />
        <Stat label="CPU usage" value={`${(metrics?.totalCpuPercent ?? 0).toFixed(1)}%`} sub="All FeverDream processes" />
        <Stat label="Open tabs" value={String(awakeTabs)} sub={`${sleepingTabs} sleeping`} />
        <Stat
          label="System memory"
          value={memory ? `${memory.usedPercent.toFixed(0)}%` : '—'}
          sub={memory ? `${formatBytes(memory.freeMB * 1024 * 1024)} free of ${formatBytes(memory.totalMB * 1024 * 1024)}` : ''}
        />
      </div>

      <div className="card">
        <div className="panel-row" style={{ marginBottom: 12 }}>
          <h3 style={{ margin: 0 }}>Usage over time</h3>
          <div className="chart-legend">
            <span>
              <span className="legend-line" /> Memory
            </span>
            <span>
              <span className="legend-line neutral" /> CPU
            </span>
          </div>
        </div>
        <UsageChart history={history} maxMem={maxMem} maxCpu={maxCpu} />
      </div>

      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <div className="panel-row" style={{ padding: '12px 16px', borderBottom: '1px solid var(--fd-border)' }}>
          <h3 style={{ margin: 0 }}>Tabs</h3>
          <div className="row" style={{ gap: 6 }}>
            <ArrowUpDown size={16} className="faint" strokeWidth={1.5} />
            <select className="input input-sm" style={{ width: 'auto' }} value={sortKey} onChange={(e) => setSortKey(e.target.value as SortKey)} aria-label="Sort tabs">
              <option value="memory">Sort by memory</option>
              <option value="cpu">Sort by CPU</option>
              <option value="title">Sort by title</option>
            </select>
          </div>
        </div>
        {rows.length === 0 ? (
          <div className="empty">No tab metrics available yet. Open a page and check back.</div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="list">
              <thead>
                <tr>
                  <th>Tab</th>
                  <th className="num" style={{ width: 160 }}>Memory</th>
                  <th className="num" style={{ width: 100 }}>CPU</th>
                  <th style={{ width: 190, textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.tabId}>
                    <td>
                      <div className="row" style={{ gap: 8 }}>
                        {r.sleeping && <Moon size={16} style={{ color: 'var(--fd-text-faint)' }} strokeWidth={1.5} />}
                        <div style={{ minWidth: 0 }}>
                          <div className="tab-table-title" title={r.title}>
                            {r.title}
                            {r.isActive && (
                              <span className="pill accent" style={{ marginLeft: 6 }}>
                                Active
                              </span>
                            )}
                            {r.sleeping && (
                              <span className="pill" style={{ marginLeft: 6 }}>
                                Sleeping
                              </span>
                            )}
                          </div>
                          <div className="tab-table-url" title={r.url}>
                            {r.url}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td>
                      <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}>
                        <span className="mono" style={{ width: 68, textAlign: 'right' }}>
                          {r.memoryMB.toFixed(1)} MB
                        </span>
                        <span className="meter" style={{ width: 48 }} aria-hidden="true">
                          <span style={{ width: `${Math.min(100, (r.memoryMB / Math.max(1, metrics?.totalMemoryMB ?? 1)) * 100)}%` }} />
                        </span>
                      </div>
                    </td>
                    <td className="mono num">{r.cpuPercent.toFixed(1)}%</td>
                    <td>
                      <div className="row" style={{ gap: 4, justifyContent: 'flex-end' }}>
                        {r.sleeping ? (
                          <button
                            className="btn ghost sm"
                            title="Wake this tab"
                            onClick={() => {
                              void fd.tabs.wake(r.tabId).then(() => {
                                show('Tab woken');
                                refreshAll();
                              });
                            }}
                          >
                            <Sun size={16} strokeWidth={1.5} /> Wake
                          </button>
                        ) : (
                          <button
                            className="btn ghost sm"
                            title="Put this tab to sleep"
                            onClick={() => {
                              void fd.tabs.sleep(r.tabId).then(() => {
                                show('Tab put to sleep');
                                refreshAll();
                              });
                            }}
                          >
                            <Moon size={16} strokeWidth={1.5} /> Sleep
                          </button>
                        )}
                        <button
                          className="btn ghost sm"
                          title="Free memory by closing this tab"
                          style={{ color: 'var(--fd-bad)' }}
                          onClick={() => {
                            void fd.control.killTab(r.tabId).then(() => {
                              show('Tab closed');
                              refreshAll();
                            });
                          }}
                        >
                          <XCircle size={16} strokeWidth={1.5} /> Kill
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="section-title">Resource saving</div>
      <div className="card">
        <div className="panel-row" style={{ padding: '10px 0', borderBottom: '1px solid var(--fd-border)' }}>
          <div>
            <div className="toggle-row-label">Auto-sleep inactive tabs</div>
            <div className="toggle-row-desc">Tabs idle for longer than this are put to sleep to release memory. Pinned and audible tabs are kept awake.</div>
          </div>
          <select className="input input-sm" style={{ width: 'auto' }} value={String(settings?.autoSleepMinutes ?? 30)} onChange={(e) => void update({ autoSleepMinutes: Number(e.target.value) })}>
            <option value="0">Never</option>
            <option value="5">5 minutes</option>
            <option value="15">15 minutes</option>
            <option value="30">30 minutes</option>
            <option value="60">1 hour</option>
            <option value="180">3 hours</option>
          </select>
        </div>
        <div className="panel-row" style={{ padding: '10px 0', borderBottom: '1px solid var(--fd-border)' }}>
          <div>
            <div className="toggle-row-label">Low memory mode</div>
            <div className="toggle-row-desc">Sleep background tabs sooner on machines with limited RAM.</div>
          </div>
          <button className={cx('switch', settings?.lowMemoryMode && 'on')} role="switch" aria-checked={!!settings?.lowMemoryMode} aria-label="Low memory mode" onClick={() => void update({ lowMemoryMode: !settings?.lowMemoryMode })} />
        </div>
        <div className="panel-row" style={{ padding: '10px 0' }}>
          <div>
            <div className="toggle-row-label">Background throttling</div>
            <div className="toggle-row-desc">Reduce timer frequency and CPU use for hidden windows and background tabs.</div>
          </div>
          <button className={cx('switch', settings?.backgroundThrottling && 'on')} role="switch" aria-checked={!!settings?.backgroundThrottling} aria-label="Background throttling" onClick={() => void update({ backgroundThrottling: !settings?.backgroundThrottling })} />
        </div>
      </div>
      <InlineToast toast={toast} />
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="stat">
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  );
}

function UsageChart({ history, maxMem, maxCpu }: { history: { mem: number; cpu: number }[]; maxMem: number; maxCpu: number }) {
  const w = 960;
  const h = 192;
  const padTop = 12;
  const padBottom = 22;
  const padRight = 8;
  if (history.length < 2) {
    return <div className="empty">Collecting samples. Leave this page open to see usage over time.</div>;
  }
  const plotH = h - padTop - padBottom;
  const plotW = w - padRight;
  const xAt = (i: number) => (i / (history.length - 1)) * plotW;
  const yAt = (value: number, max: number) => padTop + plotH - Math.min(1, value / max) * plotH;
  const line = (key: 'mem' | 'cpu', max: number) => history.map((p, i) => `${xAt(i).toFixed(1)},${yAt(p[key], max).toFixed(1)}`).join(' ');
  const area = (key: 'mem' | 'cpu', max: number) => `${line(key, max)} ${plotW},${padTop + plotH} 0,${padTop + plotH}`;
  const latestMem = history[history.length - 1].mem;
  const latestCpu = history[history.length - 1].cpu;
  return (
    <svg className="chart-wrap" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role="img" aria-label="Memory and CPU usage over time">
      {[0, 0.25, 0.5, 0.75, 1].map((f) => {
        const y = padTop + plotH * f;
        return (
          <g key={f}>
            <line x1={0} x2={plotW} y1={y} y2={y} stroke="var(--fd-border)" strokeWidth={1} />
            <text x={2} y={Math.max(10, y - 3)} fill="var(--fd-text-faint)" fontSize={9} fontFamily="ui-monospace, monospace" style={{ fontVariantNumeric: 'tabular-nums' }}>
              {Math.round((1 - f) * maxMem)} MB
            </text>
            <text x={w - 2} y={Math.max(10, y - 3)} textAnchor="end" fill="var(--fd-text-faint)" fontSize={9} fontFamily="ui-monospace, monospace" style={{ fontVariantNumeric: 'tabular-nums' }}>
              {Math.round((1 - f) * maxCpu)}%
            </text>
          </g>
        );
      })}
      <polygon points={area('mem', maxMem)} fill="var(--fd-accent-soft)" />
      <polyline points={line('mem', maxMem)} fill="none" stroke="var(--fd-accent)" strokeWidth={1.75} strokeLinejoin="round" strokeLinecap="round" />
      <polyline points={line('cpu', maxCpu)} fill="none" stroke="var(--fd-text-faint)" strokeWidth={1.25} strokeDasharray="3 4" strokeLinejoin="round" />
      <line x1={0} x2={plotW} y1={padTop + plotH} y2={padTop + plotH} stroke="var(--fd-border-strong)" strokeWidth={1.5} />
      <text x={2} y={h - 6} fill="var(--fd-text-faint)" fontSize={9} fontFamily="ui-monospace, monospace">
        {history.length} samples · mem {latestMem.toFixed(0)} MB · cpu {latestCpu.toFixed(1)}%
      </text>
    </svg>
  );
}
