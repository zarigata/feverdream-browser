import { describe, it, expect, vi } from 'vitest';

vi.mock('electron', () => ({ WebContentsView: class {}, shell: { openExternal: async () => undefined } }));
vi.mock('../src/main/logger', () => ({ log: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
vi.mock('../src/main/tab', () => ({ INTERNAL_TITLES: {}, Tab: class {} }));
const { TabManager } = await import('../src/main/tabs');

function harness(layout: Record<string, { n: number; private?: boolean }>, activeWindow = 'w1') {
  const tm = Object.create(TabManager.prototype) as InstanceType<typeof TabManager> & Record<string, unknown>;
  const tabs = new Map<string, Record<string, unknown>>();
  const order = new Map<string, string[]>();
  const priv = new Map<string, boolean>();
  for (const [w, spec] of Object.entries(layout)) {
    order.set(w, []);
    priv.set(w, !!spec.private);
    for (let i = 0; i < spec.n; i++) {
      const id = `${w}t${i}`;
      tabs.set(id, { id, windowId: w, isActive: false, isPrivate: !!spec.private, isSleeping: false, url: `https://${id}.example/`, title: id, view: null, webContents: null, emitChange() {}, destroy() {}, wake() {} });
      order.get(w)!.push(id);
    }
  }
  const reopened: { windowId: string; url: string }[] = [];
  const newWindows: string[] = [];
  Object.assign(tm, {
    tabs, order, activeTab: new Map(), wcToTabId: new Map(), closedStack: [],
    ctx: { bus: { emit() {} }, media: { removeTab() {} }, miniPlayer: { onTabClosed() {} } },
    windows: {
      state: (w: string) => (order.has(w) ? { isPrivate: priv.get(w) } : null),
      getActiveWindowId: () => activeWindow,
      getBaseWindow: () => null, isTabDetached: () => false, applyLayout() {}, broadcast() {},
      close: async () => undefined,
      create: async (o: { url: string }) => { newWindows.push(o.url); return 'wNew'; },
    },
  });
  tm.create = (async (windowId: string, o: { url: string }) => { reopened.push({ windowId, url: o.url }); return {}; }) as never;
  const dropWindow = (w: string) => { tm.onWindowClosed(w); order.delete(w); };
  return { tm, reopened, newWindows, dropWindow };
}

/** Oracle: a stack capped at 25 keeps the most recent 25 closes, reopened newest first. */
const oracle = (closed: string[]) => closed.slice(-25).reverse();

describe('closed-tab stack cap: 24 / 25 / 26 closes', () => {
  for (const n of [24, 25, 26]) {
    it(`${n} closes -> reopen order matches the oracle, then nothing`, async () => {
      const h = harness({ w1: { n: n + 1 } });
      const closed: string[] = [];
      for (let i = 0; i < n; i++) { await h.tm.close(`w1t${i}`); closed.push(`https://w1t${i}.example/`); }
      for (let i = 0; i < 30; i++) h.tm.reopenClosed();
      expect(h.reopened.map((r) => r.url)).toEqual(oracle(closed));
      expect(h.reopened.length).toBe(Math.min(n, 25));
    });
  }
});

describe('closed private tabs never reopen outside their private window', () => {
  it('reopen while the private window is open stays in it', async () => {
    const h = harness({ w1: { n: 2 }, p1: { n: 2, private: true } }, 'p1');
    await h.tm.close('p1t0');
    h.tm.reopenClosed();
    expect(h.reopened).toEqual([{ windowId: 'p1', url: 'https://p1t0.example/' }]);
  });

  it('after the private window closes, its closed tabs are forgotten (no leak into a normal window)', async () => {
    const h = harness({ w1: { n: 2 }, p1: { n: 3, private: true } });
    await h.tm.close('w1t0');
    await h.tm.close('p1t0');
    await h.tm.close('p1t1');
    h.dropWindow('p1');
    h.tm.reopenClosed();
    h.tm.reopenClosed();
    expect(h.reopened).toEqual([{ windowId: 'w1', url: 'https://w1t0.example/' }]);
    expect(h.newWindows).toEqual([]);
  });
});

describe('closed-tab stack: error-page tabs reopen their original site (24 / 25 / 26, boundary tab failed)', () => {
  const err = (u: string) => `feverdream://error?url=${encodeURIComponent(u)}&code=-105&desc=ERR_NAME_NOT_RESOLVED`;
  for (const n of [24, 25, 26]) {
    it(`${n} closes with every 5th tab and the boundary tab on an error page`, async () => {
      const h = harness({ w1: { n: n + 1 } });
      const tabs = (h.tm as unknown as { tabs: Map<string, { url: string }> }).tabs;
      const closed: string[] = [];
      for (let i = 0; i < n; i++) {
        const site = `https://w1t${i}.example/`;
        if (i % 5 === 0 || i === n - 1) tabs.get(`w1t${i}`)!.url = err(site);
        await h.tm.close(`w1t${i}`);
        closed.push(site);
      }
      for (let i = 0; i < 30; i++) h.tm.reopenClosed();
      expect(h.reopened.map((r) => r.url)).toEqual(oracle(closed));
    });
  }

  it('an error page wrapping a non-http(s) target is still not reopenable', async () => {
    const h = harness({ w1: { n: 2 } });
    (h.tm as unknown as { tabs: Map<string, { url: string }> }).tabs.get('w1t0')!.url = err('javascript:alert(1)');
    await h.tm.close('w1t0');
    h.tm.reopenClosed();
    expect(h.reopened).toEqual([]);
  });
});
