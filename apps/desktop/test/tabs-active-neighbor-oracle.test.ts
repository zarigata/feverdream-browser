import { describe, it, expect, vi } from 'vitest';

vi.mock('electron', () => ({ WebContentsView: class {}, shell: { openExternal: async () => undefined } }));
vi.mock('../src/main/logger', () => ({ log: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
vi.mock('../src/main/tab', () => ({ INTERNAL_TITLES: {}, Tab: class {} }));
const { TabManager } = await import('../src/main/tabs');

function fakeTab(id: string, windowId: string) {
  return { id, windowId, isActive: false, isPrivate: false, isSleeping: false, url: `https://${id}.example/`, title: id, view: null, webContents: null, lastActiveAt: 0, emitChange() {}, destroy() {}, wake() {} };
}

function harness(layout: Record<string, number>) {
  const tm = Object.create(TabManager.prototype) as InstanceType<typeof TabManager> & Record<string, unknown>;
  const tabs = new Map<string, ReturnType<typeof fakeTab>>();
  const order = new Map<string, string[]>();
  for (const [w, n] of Object.entries(layout)) {
    order.set(w, []);
    for (let i = 0; i < n; i++) { const t = fakeTab(`${w}t${i}`, w); tabs.set(t.id, t); order.get(w)!.push(t.id); }
  }
  const closed: string[] = [];
  Object.assign(tm, {
    tabs, order, activeTab: new Map<string, string | null>(), wcToTabId: new Map(), closedStack: [],
    ctx: { bus: { emit() {} }, media: { removeTab() {} }, miniPlayer: { onTabClosed() {} } },
    windows: {
      state: (w: string) => (order.has(w) ? { isPrivate: false } : null),
      getBaseWindow: () => null, isTabDetached: () => false, applyLayout() {}, broadcast() {},
      close: async (w: string) => { closed.push(w); },
    },
  });
  return { tm, order, closed, active: (w: string) => (tm.activeTab as Map<string, string | null>).get(w) ?? null };
}

/** Oracle: the tab now sitting at the removed index (right neighbour), else the new last tab. */
const neighbour = (ids: string[], removedAt: number) => {
  const rest = ids.filter((_, i) => i !== removedAt);
  return rest.length ? rest[Math.min(removedAt, rest.length - 1)] : null;
};

describe('which tab becomes active after the active tab leaves (independent oracle)', () => {
  for (const n of [1, 2, 3, 5]) {
    for (let at = 0; at < n; at++) {
      it(`close active at ${at} of ${n}`, async () => {
        const h = harness({ w1: n });
        const ids = [...h.order.get('w1')!];
        await h.tm.activate(ids[at]);
        await h.tm.close(ids[at]);
        expect(h.active('w1')).toBe(neighbour(ids, at));
      });
      it(`move active at ${at} of ${n} to another window`, async () => {
        const h = harness({ w1: n, w2: 1 });
        const ids = [...h.order.get('w1')!];
        await h.tm.activate(ids[at]);
        await h.tm.move(ids[at], 'w2');
        const want = neighbour(ids, at);
        expect(h.active('w1')).toBe(want);
        expect(h.closed).toEqual(want ? [] : ['w1']);
        expect(h.active('w2')).toBe(ids[at]);
      });
    }
  }
});
