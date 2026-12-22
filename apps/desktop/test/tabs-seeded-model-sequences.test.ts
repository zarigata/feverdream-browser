import { describe, it, expect, vi } from 'vitest';

vi.mock('electron', () => ({ WebContentsView: class {}, shell: { openExternal: async () => undefined } }));
vi.mock('../src/main/logger', () => ({ log: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
vi.mock('../src/main/tab', () => ({ INTERNAL_TITLES: {}, Tab: class {} }));
const { TabManager } = await import('../src/main/tabs');

function mulberry32(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

type Model = { order: Map<string, string[]>; active: Map<string, string | null> };

function harness(windows: string[], perWindow: number) {
  const tm = Object.create(TabManager.prototype) as InstanceType<typeof TabManager> & Record<string, unknown>;
  const tabs = new Map<string, Record<string, unknown>>();
  const order = new Map<string, string[]>();
  const model: Model = { order: new Map(), active: new Map() };
  for (const w of windows) {
    order.set(w, []);
    for (let i = 0; i < perWindow; i++) {
      const id = `${w}t${i}`;
      tabs.set(id, { id, windowId: w, isActive: false, isPrivate: false, isSleeping: false, url: `https://${id}.example/`, title: id, view: null, webContents: null, emitChange() {}, destroy() {}, wake() {} });
      order.get(w)!.push(id);
    }
    model.order.set(w, [...order.get(w)!]);
  }
  const live = new Set(windows);
  Object.assign(tm, {
    tabs, order, activeTab: new Map(), wcToTabId: new Map(), closedStack: [],
    ctx: { bus: { emit() {} }, media: { removeTab() {} }, miniPlayer: { onTabClosed() {} } },
    windows: {
      state: (w: string) => (live.has(w) ? { isPrivate: false } : null),
      getBaseWindow: () => null, isTabDetached: () => false, applyLayout() {}, broadcast() {},
      close: async (w: string) => { live.delete(w); tm.onWindowClosed(w); },
    },
  });
  return { tm, tabs, order, model, live };
}

/** Reference model: remove at index -> neighbour at same index (clamped); empty window closes. */
function modelRemove(m: Model, w: string, id: string) {
  const ids = m.order.get(w)!;
  const at = ids.indexOf(id);
  ids.splice(at, 1);
  if (m.active.get(w) === id) {
    if (ids.length) m.active.set(w, ids[Math.min(at, ids.length - 1)]);
    else { m.order.delete(w); m.active.delete(w); }
  }
}

describe('TabManager vs reference model over seeded close/move/activate sequences (seed 49)', () => {
  for (const seed of [49, 4949, 494949]) {
    it(`seed ${seed}`, async () => {
      const rnd = mulberry32(seed);
      const h = harness(['w1', 'w2', 'w3'], 5);
      for (const w of ['w1', 'w2', 'w3']) { const first = h.order.get(w)![0]; await h.tm.activate(first); h.model.active.set(w, first); }
      for (let step = 0; step < 80 && h.live.size > 0; step++) {
        const wins = [...h.live];
        const w = wins[Math.floor(rnd() * wins.length)];
        const ids = h.order.get(w) ?? [];
        if (!ids.length) continue;
        const id = ids[Math.floor(rnd() * ids.length)];
        const op = rnd();
        if (op < 0.35) {
          await h.tm.activate(id);
          h.model.active.set(w, id);
        } else if (op < 0.65) {
          await h.tm.close(id);
          modelRemove(h.model, w, id);
        } else {
          const dests = wins.filter((x) => x !== w);
          if (!dests.length) continue;
          const d = dests[Math.floor(rnd() * dests.length)];
          const idx = Math.floor(rnd() * ((h.order.get(d)?.length ?? 0) + 2)) - 1;
          await h.tm.move(id, d, idx);
          modelRemove(h.model, w, id);
          const dest = h.model.order.get(d)!;
          dest.splice(Math.max(0, Math.min(idx, dest.length)), 0, id);
          h.model.active.set(d, id);
        }
        for (const win of h.live) {
          expect(h.order.get(win), `step ${step} order ${win}`).toEqual(h.model.order.get(win));
          const act = h.tm.getActiveTabId(win);
          expect(act, `step ${step} active ${win}`).toBe(h.model.active.get(win));
          expect(act && h.order.get(win)!.includes(act), `step ${step} active belongs to ${win}`).toBe(true);
          expect((h.tabs.get(act!) as { windowId: string }).windowId).toBe(win);
        }
        expect([...h.live].sort()).toEqual([...h.model.order.keys()].sort());
        const all = [...h.live].flatMap((x) => h.order.get(x)!);
        expect(new Set(all).size).toBe(all.length);
        expect(all.length).toBe(h.tabs.size);
      }
    });
  }
});
