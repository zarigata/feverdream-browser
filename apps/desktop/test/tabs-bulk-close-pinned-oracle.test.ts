import { describe, it, expect, vi } from 'vitest';

vi.mock('electron', () => ({ WebContentsView: class {}, shell: { openExternal: async () => undefined } }));
vi.mock('../src/main/logger', () => ({ log: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
vi.mock('../src/main/tab', () => ({ INTERNAL_TITLES: {}, Tab: class {} }));
const { TabManager } = await import('../src/main/tabs');

function mulberry32(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function harness(pinned: boolean[]) {
  const tm = Object.create(TabManager.prototype) as InstanceType<typeof TabManager> & Record<string, unknown>;
  const tabs = new Map<string, Record<string, unknown>>();
  const ids = pinned.map((_, i) => `t${i}`);
  const woken: string[] = [];
  ids.forEach((id, i) => {
    const t: Record<string, unknown> = { id, windowId: 'w1', isActive: false, isPinned: pinned[i], isPrivate: false, isSleeping: true, url: `https://${id}.example/`, title: id, view: null, emitChange() {}, destroy() {} };
    t.wake = () => { woken.push(id); t.isSleeping = false; };
    t.snapshot = () => ({ ...t });
    tabs.set(id, t);
  });
  Object.assign(tm, {
    tabs, order: new Map([['w1', [...ids]]]), activeTab: new Map(), wcToTabId: new Map(), closedStack: [],
    ctx: { bus: { emit() {} }, media: { removeTab() {} }, miniPlayer: { onTabClosed() {} } },
    windows: { state: () => ({ isPrivate: false }), getBaseWindow: () => null, isTabDetached: () => false, applyLayout() {}, broadcast() {}, close: async () => undefined },
  });
  return { tm, woken, order: () => (tm as unknown as { order: Map<string, string[]> }).order.get('w1') };
}

/** Oracle (Chrome semantics): bulk closes never touch pinned tabs. */
const oracle = (ids: string[], pinned: Set<string>, anchor: string, kind: 'others' | 'right') => {
  const at = ids.indexOf(anchor);
  return ids.filter((id, i) => id === anchor || pinned.has(id) || (kind === 'right' && i < at));
};

describe('closeOthers / closeToRight keep pinned tabs and do not wake doomed tabs (seed 53)', () => {
  for (const kind of ['others', 'right'] as const) {
    it(`${kind}: seeded layouts, anchor and active at every position`, async () => {
      const rnd = mulberry32(kind === 'others' ? 53 : 5353);
      for (let round = 0; round < 40; round++) {
        const n = 1 + Math.floor(rnd() * 7);
        const pc = Math.floor(rnd() * (n + 1));
        const flags = Array.from({ length: n }, (_, i) => i < pc);
        const h = harness(flags);
        const ids = h.order()!.slice();
        const anchor = ids[Math.floor(rnd() * n)];
        const active = ids[Math.floor(rnd() * n)];
        await h.tm.activate(active);
        h.woken.length = 0;
        const want = oracle(ids, new Set(ids.filter((_, i) => flags[i])), anchor, kind);
        await (kind === 'others' ? h.tm.closeOthers(anchor) : h.tm.closeToRight(anchor));
        const ctx = `round ${round} n=${n} pinned=${pc} anchor=${anchor} active=${active}`;
        expect(h.order(), ctx).toEqual(want);
        const act = h.tm.getActiveTabId('w1');
        expect(want.includes(act!), ctx).toBe(true);
        expect(act, ctx).toBe(kind === 'others' || !want.includes(active) ? anchor : active);
        expect(h.woken.filter((id) => !want.includes(id)), `${ctx} woke doomed tabs`).toEqual([]);
      }
    });
  }
});
