import { describe, it, expect, vi } from 'vitest';

vi.mock('electron', () => ({ WebContentsView: class {}, shell: { openExternal: async () => undefined } }));
vi.mock('../src/main/logger', () => ({ log: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
vi.mock('../src/main/tab', () => ({ INTERNAL_TITLES: {}, Tab: class {} }));
const { TabManager } = await import('../src/main/tabs');

/** Renderer display rule (useBrowserState.sortTabs): pinned first, stable. */
const visual = (ids: string[], pinned: Set<string>) => [...ids.filter((i) => pinned.has(i)), ...ids.filter((i) => !pinned.has(i))];

function harness(n: number) {
  const tm = Object.create(TabManager.prototype) as InstanceType<typeof TabManager> & Record<string, unknown>;
  const tabs = new Map<string, Record<string, unknown>>();
  const ids = Array.from({ length: n }, (_, i) => `t${i}`);
  const moved: string[][] = [];
  for (const id of ids) {
    const t: Record<string, unknown> = { id, windowId: 'w1', isActive: false, isPinned: false, isPrivate: false, url: `https://${id}.example/`, title: id, view: null, emitChange() {}, destroy() {}, wake() {} };
    t.setPinned = (p: boolean) => { t.isPinned = p; };
    tabs.set(id, t);
  }
  Object.assign(tm, {
    tabs, order: new Map([['w1', [...ids]]]), activeTab: new Map(), wcToTabId: new Map(), closedStack: [],
    ctx: { bus: { emit() {} }, media: { removeTab() {} }, miniPlayer: { onTabClosed() {} } },
    windows: {
      state: () => ({ isPrivate: false }), getBaseWindow: () => null, isTabDetached: () => false, applyLayout() {},
      broadcast: (ch: string, p: { tabIds?: string[] }) => { if (p?.tabIds) moved.push(p.tabIds); },
      close: async () => undefined,
    },
  });
  return { tm, tabs, moved };
}

describe('pin keeps main order equal to the rendered strip; close activates the visual neighbour', () => {
  for (const pinAt of [-1, 0, 1, 3, 4, 5]) {
    it(`pin index ${pinAt} of 5, close it while active`, async () => {
      const h = harness(5);
      const id = `t${pinAt}`;
      if (!h.tabs.has(id)) {
        await h.tm.setPinned(id, true);
        expect(h.tm.getOrder?.('w1') ?? (h.tm as unknown as { order: Map<string, string[]> }).order.get('w1')).toEqual(['t0', 't1', 't2', 't3', 't4']);
        return;
      }
      await h.tm.activate(id);
      await h.tm.setPinned(id, true);
      const order = (h.tm as unknown as { order: Map<string, string[]> }).order.get('w1')!;
      const pinned = new Set([...h.tabs.values()].filter((t) => t.isPinned).map((t) => t.id as string));
      expect(order).toEqual(visual(order, pinned));
      const before = visual(order, pinned);
      const vi0 = before.indexOf(id);
      await h.tm.close(id);
      const after = before.filter((x) => x !== id);
      expect(h.tm.getActiveTabId('w1')).toBe(after[Math.min(vi0, after.length - 1)]);
    });
  }

  it('pins append to the pinned zone; unpin lands at the first unpinned slot; repeat pin is a no-op broadcast', async () => {
    const h = harness(5);
    await h.tm.setPinned('t3', true);
    await h.tm.setPinned('t1', true);
    const order = () => (h.tm as unknown as { order: Map<string, string[]> }).order.get('w1');
    expect(order()).toEqual(['t3', 't1', 't0', 't2', 't4']);
    const n = h.moved.length;
    await h.tm.setPinned('t1', true);
    expect(h.moved.length).toBe(n);
    await h.tm.setPinned('t3', false);
    expect(order()).toEqual(['t1', 't3', 't0', 't2', 't4']);
    expect(h.moved.at(-1)).toEqual(order());
  });
});
