import { describe, it, expect, vi } from 'vitest';

vi.mock('electron', () => ({ WebContentsView: class {}, shell: { openExternal: async () => undefined } }));
vi.mock('../src/main/logger', () => ({ log: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
vi.mock('../src/main/tab', () => {
  let n = 0;
  class Tab {
    id = `t${n++}`; windowId: string; isPrivate: boolean; url: string; title = ''; isPinned = false; isActive = false; isSleeping = false; view = null;
    constructor(o: { windowId: string; isPrivate: boolean; url: string }) { this.windowId = o.windowId; this.isPrivate = o.isPrivate; this.url = o.url; }
    setPinned(p: boolean) { this.isPinned = p; }
    emitChange() {} destroy() {} wake() {} snapshot() { return { ...this }; } toState() { return { ...this }; }
  }
  return { INTERNAL_TITLES: {}, Tab };
});
const { TabManager } = await import('../src/main/tabs');

function mulberry32(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function harness() {
  const tm = Object.create(TabManager.prototype) as InstanceType<typeof TabManager> & Record<string, unknown>;
  const live = new Set(['w1', 'w2']);
  const moved = new Map<string, string[]>();
  Object.assign(tm, {
    tabs: new Map(), order: new Map([['w1', []], ['w2', []]]), activeTab: new Map(), wcToTabId: new Map(), closedStack: [],
    preloadPath: '', wireTab() {},
    ctx: { bus: { emit() {} }, media: { removeTab() {} }, miniPlayer: { onTabClosed() {} }, settings: { get: () => ({ newTabUrl: 'feverdream://newtab' }) } },
    windows: {
      state: (w: string) => (live.has(w) ? { isPrivate: false } : null), getBaseWindow: () => null, isTabDetached: () => false, applyLayout() {}, setFindBar() {},
      broadcast: (_c: string, p: { tabIds?: string[]; windowId?: string }) => { if (p?.tabIds && p.windowId) moved.set(p.windowId, [...p.tabIds]); },
      close: async (w: string) => { live.delete(w); tm.onWindowClosed(w); },
    },
  });
  return { tm, live, moved, order: (tm as unknown as { order: Map<string, string[]> }).order, tabs: (tm as unknown as { tabs: Map<string, { isPinned: boolean; windowId: string }> }).tabs };
}

describe('pinned zone invariant under seeded create/duplicate/pin/move/reorder/close sequences (seed 52)', () => {
  for (const seed of [52, 5252, 525252]) {
    it(`seed ${seed}`, async () => {
      const rnd = mulberry32(seed);
      const h = harness();
      for (const w of ['w1', 'w2']) for (let i = 0; i < 3; i++) await h.tm.create(w, { url: `https://${w}-${i}.example/` });
      const ops: string[] = [];
      for (let step = 0; step < 120 && h.live.size; step++) {
        const wins = [...h.live];
        const w = wins[Math.floor(rnd() * wins.length)];
        const ids = h.order.get(w) ?? [];
        const pick = () => ids[Math.floor(rnd() * ids.length)];
        const r = rnd();
        const idx = Math.floor(rnd() * (ids.length + 3)) - 1;
        if (r < 0.18 || !ids.length) { ops.push(`create ${w}@${idx}`); await h.tm.create(w, { url: `https://s${step}.example/`, index: idx }); }
        else if (r < 0.28) { const id = pick(); ops.push(`dup ${id}`); await h.tm.duplicate(id); }
        else if (r < 0.5) { const id = pick(); const p = !h.tabs.get(id)!.isPinned; ops.push(`pin ${id} ${p}`); await h.tm.setPinned(id, p); }
        else if (r < 0.65) { const other = wins.find((x) => x !== w); if (!other) continue; const id = pick(); ops.push(`move ${id}->${other}@${idx}`); await h.tm.move(id, other, idx); }
        else if (r < 0.85) { const perm = [...ids].sort(() => rnd() - 0.5); ops.push(`reorder ${w} ${perm}`); await h.tm.reorder(w, perm); }
        else { const id = pick(); ops.push(`close ${id}`); await h.tm.close(id); }
        const all: string[] = [];
        for (const win of h.live) {
          const o = h.order.get(win)!;
          const flags = o.map((id) => h.tabs.get(id)!.isPinned);
          const firstUnpinned = flags.indexOf(false);
          expect(firstUnpinned === -1 || flags.slice(firstUnpinned).every((p) => !p), `step ${step} ${win} pinned-first after: ${ops.slice(-3).join(' | ')}`).toBe(true);
          for (const id of o) expect(h.tabs.get(id)!.windowId).toBe(win);
          all.push(...o);
        }
        expect(new Set(all).size).toBe(all.length);
        expect(all.length).toBe(h.tabs.size);
      }
    });
  }
});
