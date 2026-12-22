import { describe, it, expect, vi } from 'vitest';

/* ---- minimal hook runtime standing in for React (no DOM tooling in repo) ---- */
type Inst = { slots: unknown[]; effects: { deps?: unknown[]; cleanup?: () => void }[]; render: () => void; cursor: number; ecursor: number; pending: (() => void)[] };
let cur: Inst | null = null;
const depsChanged = (a?: unknown[], b?: unknown[]) => !a || !b || a.length !== b.length || a.some((x, i) => !Object.is(x, b[i]));
vi.mock('react', () => ({
  useState: <T,>(init: T | (() => T)) => {
    const inst = cur!; const i = inst.cursor++;
    if (!(i in inst.slots)) inst.slots[i] = typeof init === 'function' ? (init as () => T)() : init;
    const set = (v: T | ((p: T) => T)) => {
      const next = typeof v === 'function' ? (v as (p: T) => T)(inst.slots[i] as T) : v;
      if (!Object.is(next, inst.slots[i])) { inst.slots[i] = next; inst.render(); }
    };
    return [inst.slots[i], set];
  },
  useMemo: <T,>(fn: () => T, deps: unknown[]) => {
    const inst = cur!; const i = inst.cursor++;
    const prev = inst.slots[i] as { v: T; deps: unknown[] } | undefined;
    if (!prev || depsChanged(prev.deps, deps)) inst.slots[i] = { v: fn(), deps };
    return (inst.slots[i] as { v: T }).v;
  },
  useCallback: <T,>(fn: T, deps: unknown[]) => {
    const inst = cur!; const i = inst.cursor++;
    const prev = inst.slots[i] as { v: T; deps: unknown[] } | undefined;
    if (!prev || depsChanged(prev.deps, deps)) inst.slots[i] = { v: fn, deps };
    return (inst.slots[i] as { v: T }).v;
  },
  useEffect: (fn: () => void | (() => void), deps?: unknown[]) => {
    const inst = cur!; const i = inst.ecursor++;
    const prev = inst.effects[i];
    if (!prev || depsChanged(prev.deps, deps)) {
      inst.pending.push(() => { prev?.cleanup?.(); const c = fn(); inst.effects[i] = { deps, cleanup: c || undefined }; });
      if (!prev) inst.effects[i] = { deps };
    }
  },
}));

/* ---- fake preload bridge: per-window channel subscribers ---- */
const subs = new Map<string, Map<string, Set<(p: unknown) => void>>>();
let windowParam = '';
const listeners = (wid: string, ch: string) => { if (!subs.has(wid)) subs.set(wid, new Map()); const m = subs.get(wid)!; if (!m.has(ch)) m.set(ch, new Set()); return m.get(ch)!; };
const { IPC } = await import('../src/shared/ipc');
vi.mock('../src/renderer/lib/fd', () => {
  const on = (ch: string) => (cb: (p: unknown) => void) => { const s = listeners(windowParam, ch); s.add(cb); return () => s.delete(cb); };
  const noop = () => () => undefined;
  return {
    getWindowIdParam: () => windowParam,
    fd: {
      tabs: {
        list: async () => main!.tm.getWindowTabs(windowParam).map((t: { snapshot: () => unknown }) => t.snapshot()),
        onCreated: on(IPC.tabCreated), onClosed: on(IPC.tabClosed), onStateChanged: on(IPC.tabStateChanged), onActivated: on(IPC.tabActivated), onMoved: on(IPC.tabMoved),
      },
      settings: { get: async () => ({}), onChanged: noop }, groups: { list: async () => [], onChanged: noop },
      window: { state: async () => null, onStateChanged: noop }, media: { list: async () => [], onChanged: noop }, bookmarks: { onChanged: noop },
    },
  };
});

vi.mock('electron', () => ({ WebContentsView: class {}, shell: { openExternal: async () => undefined } }));
vi.mock('../src/main/logger', () => ({ log: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
vi.mock('../src/main/tab', async () => {
  const { EventEmitter } = await import('node:events');
  let n = 0;
  class Tab extends EventEmitter {
    id = `t${n++}`; windowId: string; isPrivate: boolean; url: string; title = ''; isPinned = false; isActive = false; isSleeping = false; isMuted = false; view = null; webContents = null; groupId = null; isDestroyed = false;
    constructor(o: { windowId: string; isPrivate: boolean; url: string }) { super(); this.windowId = o.windowId; this.isPrivate = o.isPrivate; this.url = o.url; }
    snapshot() { return { id: this.id, windowId: this.windowId, url: this.url, title: this.title, isPinned: this.isPinned, isActive: this.isActive, isPrivate: this.isPrivate }; }
    emitChange() { if (!this.isDestroyed) this.emit('state', this.snapshot()); }
    setPinned(p: boolean) { this.isPinned = p; this.emitChange(); }
    destroy() { this.isDestroyed = true; } wake() {}
  }
  return { INTERNAL_TITLES: {}, Tab };
});
const { TabManager } = await import('../src/main/tabs');
// Non-literal specifier keeps renderer files (which use the @shared alias) out of the main tsconfig program.
const rendererHook = '../src/renderer/chrome/useBrowserState';
const { useBrowserState } = (await import(/* @vite-ignore */ rendererHook)) as { useBrowserState: () => { tabs: { id: string; isPinned: boolean; isActive: boolean }[] } };

let main: { tm: InstanceType<typeof TabManager> & Record<string, unknown> } | null = null;

function mountRenderer(wid: string) {
  windowParam = wid;
  let out: { tabs: { id: string; isPinned: boolean; isActive: boolean }[] } | null = null;
  const inst: Inst = { slots: [], effects: [], cursor: 0, ecursor: 0, pending: [], render: () => {
    const saved = cur; const savedW = windowParam;
    cur = inst; windowParam = wid; inst.cursor = 0; inst.ecursor = 0;
    out = useBrowserState();
    const run = inst.pending.splice(0);
    cur = saved; windowParam = wid;
    for (const f of run) f();
    windowParam = savedW;
  } };
  inst.render();
  return () => out!;
}

function mulberry32(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('main tab ops reach the rendered strip: renderer order/active == main (seed 55)', () => {
  for (const seed of [55, 5555]) {
    it(`seed ${seed}`, async () => {
      subs.clear();
      const live = new Set(['w1', 'w2']);
      const tm = Object.create(TabManager.prototype) as InstanceType<typeof TabManager> & Record<string, unknown>;
      Object.assign(tm, {
        tabs: new Map(), order: new Map([['w1', []], ['w2', []]]), activeTab: new Map(), wcToTabId: new Map(), closedStack: [], preloadPath: '',
        ctx: { bus: { emit() {} }, media: { removeTab() {} }, miniPlayer: { onTabClosed() {} }, settings: { get: () => ({ newTabUrl: 'feverdream://newtab' }) } },
        windows: {
          state: (w: string) => (live.has(w) ? { isPrivate: false } : null), getBaseWindow: () => null, isTabDetached: () => false, applyLayout() {}, setFindBar() {},
          broadcast: (ch: string, payload: unknown, o?: { windowId?: string }) => { for (const w of o?.windowId ? [o.windowId] : [...subs.keys()]) for (const cb of [...listeners(w, ch)]) cb(payload); },
          close: async (w: string) => { live.delete(w); tm.onWindowClosed(w); },
        },
      });
      main = { tm };
      for (const w of ['w1', 'w2']) for (let i = 0; i < 4; i++) await tm.create(w, { url: `https://${w}${i}.example/` });
      const view = { w1: mountRenderer('w1'), w2: mountRenderer('w2') } as Record<string, () => { tabs: { id: string; isPinned: boolean; isActive: boolean }[] }>;
      await flush();
      const rnd = mulberry32(seed);
      const log: string[] = [];
      for (let step = 0; step < 100 && live.size === 2; step++) {
        const w = rnd() < 0.5 ? 'w1' : 'w2';
        const other = w === 'w1' ? 'w2' : 'w1';
        const ids = (tm as unknown as { order: Map<string, string[]> }).order.get(w)!;
        if (ids.length < 2) { await tm.create(w, { url: `https://fill${step}.example/` }); log.push(`fill ${w}`); continue; }
        const id = ids[Math.floor(rnd() * ids.length)];
        const idx = Math.floor(rnd() * (ids.length + 2)) - 1;
        const r = rnd();
        if (r < 0.25) { const t = (tm as unknown as { tabs: Map<string, { isPinned: boolean }> }).tabs.get(id)!; log.push(`pin ${id} ${!t.isPinned}`); await tm.setPinned(id, !t.isPinned); }
        else if (r < 0.4) { log.push(`move ${id}->${other}@${idx}`); await tm.move(id, other, idx); }
        else if (r < 0.55) { const p = [...ids].sort(() => rnd() - 0.5); log.push(`reorder ${w}`); await tm.reorder(w, p); }
        else if (r < 0.65) { log.push(`activate ${id}`); await tm.activate(id); }
        else if (r < 0.75) { log.push(`create ${w}@${idx}`); await tm.create(w, { url: `https://c${step}.example/`, index: idx, active: rnd() < 0.5 }); }
        else if (r < 0.85) { log.push(`close ${id}`); await tm.close(id); }
        else if (r < 0.92) { log.push(`closeToRight ${id}`); await tm.closeToRight(id); }
        else { log.push(`dup ${id}`); await tm.duplicate(id); }
        await flush();
        for (const win of live) {
          const shown = view[win]().tabs;
          const ctx = `step ${step} ${win} after ${log.slice(-3).join(' | ')}`;
          expect(shown.map((t) => t.id), ctx).toEqual((tm as unknown as { order: Map<string, string[]> }).order.get(win));
          expect(shown.filter((t) => t.isActive).map((t) => t.id), `${ctx} active`).toEqual([tm.getActiveTabId(win)]);
        }
      }
    });
  }
});
