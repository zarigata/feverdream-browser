import { describe, it, expect, vi, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

vi.mock('electron', () => ({ BaseWindow: class {}, WebContentsView: class {}, screen: {}, session: {}, app: { getPath: () => '/tmp' } }));
vi.mock('../src/main/logger', () => ({ log: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
const { WindowManager } = await import('../src/main/windows');
const { Db } = await import('../src/main/db');

type Row = { url: string; title: string; favicon: string | null; pinned: boolean; muted: boolean; groupId: string | null };

const cleanup: (() => void)[] = [];
afterEach(() => { for (const f of cleanup.splice(0)) f(); });

function mulberry32(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** One app run on a profile DB: a fake tab manager holding rows per window. */
function run(dbFile: string, groups: Set<string>, opts: { failUrl?: string; initial?: Row[] } = {}) {
  const db = new Db(dbFile);
  cleanup.push(() => { try { db.close(); } catch { /* closed */ } });
  const wins = new Map<string, Row[]>();
  let n = 0;
  const tm = {
    getActiveTabId: (w: string) => (wins.get(w)?.length ? `${w}:0` : null),
    create: async (w: string, o: { url: string }) => {
      if (o.url === opts.failUrl) throw new Error('boom');
      wins.get(w)!.push({ url: o.url, title: o.url, favicon: null, pinned: false, muted: false, groupId: null });
      return { id: `${w}:${wins.get(w)!.length - 1}` };
    },
    tab: (id: string) => { const [w, i] = id.split(':'); return wins.get(w)![Number(i)]; },
    setPinned: async (id: string, v: boolean) => { tm.tab(id).pinned = v; },
    setMuted: async (id: string, v: boolean) => { tm.tab(id).muted = v; },
    setGroup: async (id: string, g: string | null) => { tm.tab(id).groupId = g; },
    captureState: (w: string) => (wins.get(w) ?? []).map((r) => ({ ...r })),
  };
  const records = new Map<string, unknown>();
  const wm = Object.create(WindowManager.prototype) as InstanceType<typeof WindowManager>;
  Object.assign(wm, {
    records, focusedWindowId: null, isQuitting: false, tabManager: tm,
    ctx: { db, settings: { get: () => ({ startupMode: 'restore' }) }, groups: { get: (id: string) => (groups.has(id) ? { id } : null) } },
    applyLayout: () => undefined,
    create: async (o: { url: string }) => {
      const id = `w${++n}`;
      wins.set(id, []);
      records.set(id, { id, private: false, base: { isDestroyed: () => false } });
      (wm as unknown as { focusedWindowId: string }).focusedWindowId = id;
      await tm.create(id, { url: o.url });
      return id;
    },
  });
  if (opts.initial) {
    wins.set('w0', opts.initial.map((r) => ({ ...r })));
    records.set('w0', { id: 'w0', private: false, base: { isDestroyed: () => false } });
    (wm as unknown as { focusedWindowId: string }).focusedWindowId = 'w0';
  }
  const tabsOf = (w: string) => wins.get(w) ?? [];
  return { wm, db, tabsOf };
}

function profile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-rt-'));
  cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'p.db');
}

const essence = (rows: Row[]) => rows.map((r) => ({ url: r.url, pinned: r.pinned, muted: r.muted, groupId: r.groupId }));

describe('session save -> restart -> restore -> save is a fixpoint (seed 33)', () => {
  it('seeded tab sets with pinned/muted/group flags at every position, including position 0', async () => {
    const rnd = mulberry32(33);
    for (let round = 0; round < 25; round++) {
      const groups = new Set(['g1', 'g2']);
      const tabs: Row[] = Array.from({ length: 1 + Math.floor(rnd() * 6) }, (_, i) => ({
        url: `https://r${round}-t${i}.example/`, title: `t${i}`, favicon: null,
        pinned: rnd() < 0.3, muted: rnd() < 0.3, groupId: rnd() < 0.4 ? (rnd() < 0.5 ? 'g1' : 'g2') : null,
      }));
      const file = profile();
      const a = run(file, groups, { initial: tabs });
      a.wm.saveSession();
      a.db.close();

      const b = run(file, groups);
      const wid = await b.wm.restoreSession();
      expect(wid, `round ${round}`).toBe('w1');
      expect(essence(b.tabsOf('w1')), `round ${round}`).toEqual(essence(tabs));
      b.wm.saveSession();
      b.db.close();

      const c = run(file, groups);
      await c.wm.restoreSession();
      expect(essence(c.tabsOf('w1')), `round ${round} second restart`).toEqual(essence(tabs));
    }
  });

  it('a group deleted between runs restores as ungrouped; one failing row is skipped, the rest keep order', async () => {
    const file = profile();
    const tabs: Row[] = ['a', 'b', 'c', 'd'].map((x, i) => ({ url: `https://${x}.example/`, title: x, favicon: null, pinned: i === 0, muted: false, groupId: i % 2 ? 'gone' : null }));
    const a = run(file, new Set(['gone']), { initial: tabs });
    a.wm.saveSession();
    a.db.close();
    const b = run(file, new Set(), { failUrl: 'https://c.example/' });
    await b.wm.restoreSession();
    expect(essence(b.tabsOf('w1'))).toEqual([
      { url: 'https://a.example/', pinned: true, muted: false, groupId: null },
      { url: 'https://b.example/', pinned: false, muted: false, groupId: null },
      { url: 'https://d.example/', pinned: false, muted: false, groupId: null },
    ]);
  });

  it('corrupted rows on disk (pinned=7, muted text, NULL favicon) restore without throwing', async () => {
    const file = profile();
    const a = run(file, new Set());
    a.db.run("INSERT INTO tab_sessions (window_id, position, url, title, favicon, pinned, muted, group_id) VALUES ('last', 5, 'https://late.example/', '', NULL, 7, 'yes', NULL)");
    a.db.run("INSERT INTO tab_sessions (window_id, position, url, title, favicon, pinned, muted, group_id) VALUES ('last', -3, 'https://early.example/', 'x', NULL, 0, 0, 'nope')");
    a.db.close();
    const b = run(file, new Set());
    await b.wm.restoreSession();
    expect(essence(b.tabsOf('w1'))).toEqual([
      { url: 'https://early.example/', pinned: false, muted: false, groupId: null },
      { url: 'https://late.example/', pinned: true, muted: true, groupId: null },
    ]);
  });
});
