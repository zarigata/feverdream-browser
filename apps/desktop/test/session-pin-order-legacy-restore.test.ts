import { describe, it, expect, vi, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

vi.mock('electron', () => ({ BaseWindow: class {}, WebContentsView: class {}, screen: {}, session: {}, app: { getPath: () => '/tmp' }, shell: {} }));
vi.mock('../src/main/logger', () => ({ log: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
vi.mock('../src/main/tab', () => ({ INTERNAL_TITLES: {}, Tab: class {} }));
const { WindowManager } = await import('../src/main/windows');
const { TabManager } = await import('../src/main/tabs');
const { Db } = await import('../src/main/db');

const cleanup: (() => void)[] = [];
afterEach(() => { for (const f of cleanup.splice(0)) f(); });

function mulberry32(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** One app run: real TabManager ordering + real WindowManager session code on a real Db file. */
function run(dbFile: string) {
  const db = new Db(dbFile);
  cleanup.push(() => { try { db.close(); } catch { /* closed */ } });
  const tm = Object.create(TabManager.prototype) as InstanceType<typeof TabManager> & Record<string, unknown>;
  const tabs = new Map<string, Record<string, unknown>>();
  const order = new Map<string, string[]>();
  let seq = 0;
  const records = new Map<string, unknown>();
  const wm = Object.create(WindowManager.prototype) as InstanceType<typeof WindowManager>;
  Object.assign(tm, {
    tabs, order, activeTab: new Map(), wcToTabId: new Map(), closedStack: [],
    ctx: { bus: { emit() {} }, media: { removeTab() {} }, miniPlayer: { onTabClosed() {} } },
    windows: { state: () => ({ isPrivate: false }), getBaseWindow: () => null, isTabDetached: () => false, applyLayout() {}, broadcast() {}, close: async () => undefined },
  });
  tm.create = (async (w: string, o: { url: string }) => {
    const id = `t${seq++}`;
    const t: Record<string, unknown> = { id, windowId: w, url: o.url, title: o.url, favicon: null, isPinned: false, isMuted: false, isPrivate: false, groupId: null };
    t.setPinned = (p: boolean) => { t.isPinned = p; };
    t.setMuted = (m: boolean) => { t.isMuted = m; };
    t.toState = () => t;
    tabs.set(id, t);
    order.get(w)!.push(id);
    return { id };
  }) as never;
  Object.assign(wm, {
    records, focusedWindowId: null, isQuitting: false, tabManager: tm,
    ctx: { db, settings: { get: () => ({ startupMode: 'restore' }) }, groups: { get: () => null } },
    applyLayout: () => undefined,
    create: async (o: { url: string }) => {
      const wid = `w${records.size + 1}`;
      order.set(wid, []);
      records.set(wid, { id: wid, private: false, base: { isDestroyed: () => false } });
      (wm as unknown as { focusedWindowId: string }).focusedWindowId = wid;
      const { id } = await tm.create(wid, { url: o.url });
      (tm as unknown as { activeTab: Map<string, string> }).activeTab.set(wid, id);
      return wid;
    },
  });
  const urls = (w: string) => (order.get(w) ?? []).map((id) => ({ url: tabs.get(id)!.url as string, pinned: tabs.get(id)!.isPinned as boolean }));
  return { wm, db, tm, urls };
}

function profile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-pin-'));
  cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'p.db');
}

const pinnedFirst = (rows: { url: string; pinned: boolean }[]) => [...rows.filter((r) => r.pinned), ...rows.filter((r) => !r.pinned)];

describe('legacy session with pinned tabs mid-strip restores pinned-first and is a fixpoint after one run (seed 51)', () => {
  it('seeded legacy layouts, 3 restarts each', async () => {
    const rnd = mulberry32(51);
    for (let round = 0; round < 30; round++) {
      const file = profile();
      const legacy = Array.from({ length: 1 + Math.floor(rnd() * 7) }, (_, i) => ({ url: `https://r${round}-p${i}.example/`, pinned: rnd() < 0.4 }));
      const seed = run(file);
      legacy.forEach((r, i) =>
        seed.db.run('INSERT INTO tab_sessions (window_id, position, url, title, favicon, pinned, muted, group_id) VALUES (?, ?, ?, ?, NULL, ?, 0, NULL)', 'last', i, r.url, r.url, r.pinned ? 1 : 0),
      );
      seed.db.close();
      const want = pinnedFirst(legacy);
      for (let restart = 0; restart < 3; restart++) {
        const app = run(file);
        const wid = await app.wm.restoreSession();
        expect(wid, `round ${round} restart ${restart}`).toBe('w1');
        expect(app.urls('w1'), `round ${round} restart ${restart}`).toEqual(want);
        app.wm.saveSession();
        const onDisk = app.db.all<{ url: string; pinned: number; position: number }>("SELECT url, pinned, position FROM tab_sessions WHERE window_id = 'last' ORDER BY position");
        expect(onDisk.map((r) => ({ url: r.url, pinned: !!r.pinned })), `round ${round} disk ${restart}`).toEqual(want);
        expect(onDisk.map((r) => r.position)).toEqual(want.map((_, i) => i));
        app.db.close();
      }
    }
  });
});

describe('damaged session rows are skipped on restore, never turned into searches (seed 70)', () => {
  const BAD = ['javascript:alert(1)', '', '   ', 'file:///etc/passwd', 'data:text/html,x', 'about:blank', 'chrome://settings', 'http://', 'not a url'];
  it('seeded mixes of good and bad rows, bad rows anywhere including position 0', async () => {
    const rnd = mulberry32(70);
    for (let round = 0; round < 40; round++) {
      const file = profile();
      const rows = Array.from({ length: 1 + Math.floor(rnd() * 7) }, (_, i) =>
        rnd() < 0.45 ? { url: BAD[Math.floor(rnd() * BAD.length)], pinned: false } : { url: rnd() < 0.2 ? 'feverdream://settings' : `https://r${round}-g${i}.example/`, pinned: false },
      );
      const seed = run(file);
      rows.forEach((r, i) => seed.db.run("INSERT INTO tab_sessions (window_id, position, url, title, favicon, pinned, muted, group_id) VALUES ('last', ?, ?, '', NULL, 0, 0, NULL)", i, r.url));
      seed.db.close();
      const good = rows.filter((r) => !BAD.includes(r.url));
      const app = run(file);
      const wid = await app.wm.restoreSession();
      const ctx = `round ${round} ${JSON.stringify(rows.map((r) => r.url))}`;
      if (good.length === 0) {
        expect(wid, ctx).toBeNull();
      } else {
        expect(wid, ctx).toBe('w1');
        expect(app.urls('w1'), ctx).toEqual(good);
      }
      app.db.close();
    }
  });
});

