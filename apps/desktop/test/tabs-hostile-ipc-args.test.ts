import { describe, it, expect, vi } from 'vitest';

vi.mock('electron', () => ({ WebContentsView: class {}, shell: { openExternal: async () => undefined } }));
vi.mock('../src/main/logger', () => ({ log: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
vi.mock('../src/main/tab', () => {
  let n = 100;
  class Tab {
    id = `n${n++}`; windowId: string; isPrivate: boolean; url: string; title = ''; isPinned = false; isActive = false; isSleeping = false; view = null;
    constructor(o: { windowId: string; isPrivate: boolean; url: string }) { this.windowId = o.windowId; this.isPrivate = o.isPrivate; this.url = o.url; }
    setPinned(p: boolean) { this.isPinned = p; }
    emitChange() {} destroy() {} wake() {} snapshot() { return { ...this }; }
  }
  return { INTERNAL_TITLES: {}, Tab };
});
const { TabManager } = await import('../src/main/tabs');
const { Tab } = await import('../src/main/tab');

function harness() {
  const tm = Object.create(TabManager.prototype) as InstanceType<typeof TabManager> & Record<string, unknown>;
  const tabs = new Map<string, InstanceType<typeof Tab> & Record<string, unknown>>();
  const order = new Map<string, string[]>([['w1', []], ['w2', []]]);
  Object.assign(tm, {
    tabs, order, activeTab: new Map(), wcToTabId: new Map(), closedStack: [], preloadPath: '', wireTab() {},
    ctx: { bus: { emit() {} }, media: { removeTab() {} }, miniPlayer: { onTabClosed() {} }, settings: { get: () => ({ newTabUrl: 'feverdream://newtab' }) } },
    windows: { state: (w: string) => (order.has(w) ? { isPrivate: false } : null), getBaseWindow: () => null, isTabDetached: () => false, applyLayout() {}, broadcast() {}, setFindBar() {}, close: async () => undefined },
  });
  return { tm, tabs, order };
}

const hostileIndex: unknown[] = [NaN, Infinity, -Infinity, -1, 1.5, '1', '', null, undefined, {}, 1e300, -0];
const hostileBool: unknown[] = ['yes', '', 0, 1, null, undefined, {}, [], 'false'];

function check(h: ReturnType<typeof harness>, label: string) {
  const all = [...h.order.values()].flat();
  expect(new Set(all).size, label).toBe(all.length);
  expect(all.length, label).toBe(h.tabs.size);
  for (const [w, ids] of h.order) {
    for (const id of ids) expect(h.tabs.get(id)!.windowId, label).toBe(w);
    const flags = ids.map((id) => h.tabs.get(id)!.isPinned);
    for (const f of flags) expect(typeof f, `${label} isPinned type`).toBe('boolean');
    const k = flags.indexOf(false);
    expect(k === -1 || flags.slice(k).every((p) => !p), `${label} pinned-first ${ids}`).toBe(true);
  }
}

async function setup() {
  const h = harness();
  for (const w of ['w1', 'w2']) for (let i = 0; i < 4; i++) await h.tm.create(w, { url: `https://${w}${i}.example/` });
  const w1 = h.order.get('w1')!;
  await h.tm.setPinned(w1[0], true);
  await h.tm.setPinned(h.order.get('w2')![0], true);
  return h;
}

describe('hostile IPC-shaped arguments to tab ops keep the tab model intact (variation 54)', () => {
  it('move() with hostile indices for pinned and unpinned tabs', async () => {
    for (const idx of hostileIndex) for (const pinnedSrc of [true, false]) {
      const h = await setup();
      const src = h.order.get('w1')!.find((id) => h.tabs.get(id)!.isPinned === pinnedSrc)!;
      try { await h.tm.move(src, 'w2', idx as number); } catch { /* rejection is fine */ }
      check(h, `move idx=${String(idx)} pinned=${pinnedSrc}`);
    }
  });

  it('create() with hostile indices', async () => {
    for (const idx of hostileIndex) {
      const h = await setup();
      try { await h.tm.create('w1', { url: 'https://x.example/', index: idx as number }); } catch { /* ok */ }
      check(h, `create idx=${String(idx)}`);
    }
  });

  it('setPinned() with non-boolean flags stores a boolean', async () => {
    for (const v of hostileBool) {
      const h = await setup();
      const id = h.order.get('w1')![2];
      try { await h.tm.setPinned(id, v as boolean); } catch { /* ok */ }
      check(h, `setPinned ${JSON.stringify(v)}`);
    }
  });

  it('reorder() with hostile payloads leaves order untouched or valid', async () => {
    const h = await setup();
    const before = [...h.order.get('w1')!];
    const payloads: unknown[] = [null, undefined, 'abcd', 42, {}, [1, 2, 3, 4], [...before.slice(0, 3), before[0]], [...before].reverse().concat('x'), new Array(4), [...before.slice(0, 3), { toString: () => before[3] }]];
    for (const p of payloads) {
      try { await h.tm.reorder('w1', p as string[]); } catch { /* ok */ }
      check(h, `reorder ${String(p)}`);
      expect([...h.order.get('w1')!].sort(), `reorder ${String(p)} same members`).toEqual([...before].sort());
    }
  });
});
