import { describe, it, expect, vi } from 'vitest';

const wa = { x: 100, y: 50, width: 1280, height: 800 };
const calls: { x: number; y: number; width: number; height: number }[] = [];

vi.mock('electron', () => {
  class BaseWindow {
    destroyed = false;
    bounds: { x: number; y: number; width: number; height: number };
    contentView = { addChildView: () => {}, removeChildView: () => {} };
    constructor(o: { x: number; y: number; width: number; height: number }) { this.bounds = { x: o.x, y: o.y, width: o.width, height: o.height }; }
    setBounds(b: { x: number; y: number; width: number; height: number }) {
      for (const v of Object.values(b)) if (!Number.isInteger(v)) throw new TypeError(`Error processing argument: ${JSON.stringify(b)}`);
      calls.push(b);
      this.bounds = b;
    }
    getBounds() { return this.bounds; }
    getContentBounds() { return this.bounds; }
    setAlwaysOnTop() {}
    setVisibleOnAllWorkspaces() {}
    show() {}
    focus() {}
    destroy() { this.destroyed = true; }
    isDestroyed() { return this.destroyed; }
    on() {}
    setTitle() {}
  }
  const display = { workArea: wa };
  return { BaseWindow, screen: { getPrimaryDisplay: () => display, getDisplayMatching: () => display } };
});

import { MiniPlayerService } from '../src/main/miniplayer';

async function opened() {
  const view = { setBounds: () => {}, setVisible: () => {} };
  const ctx = {
    bus: { emit: vi.fn() },
    tabs: { getTabWebContentsView: () => view, get: () => ({ windowId: 'w1' }) },
    windows: {},
  };
  const svc = new MiniPlayerService(ctx as never, { detachView: () => {}, reattachView: () => {} });
  await svc.open('t1');
  calls.length = 0;
  return svc;
}

describe('MiniPlayer real setBounds path (offset work area 100,50 1280x800)', () => {
  it('-1/0/+1 around the left/top and right/bottom edges', async () => {
    const svc = await opened();
    const cases: [number, number, number, number][] = [
      [99, 49, 100, 50], [100, 50, 100, 50], [101, 51, 101, 51],
      [100 + 1280 - 420 - 1, 50 + 800 - 236 - 1, 959, 613], [960, 614, 960, 614], [961, 615, 960, 614],
    ];
    for (const [x, y, ex, ey] of cases) {
      await svc.setBounds({ x, y, width: 420, height: 236 });
      expect(calls.at(-1), `${x},${y}`).toEqual({ x: ex, y: ey, width: 420, height: 236 });
    }
  });

  it('size -1/0/+1 at the minimum and the work-area maximum', async () => {
    const svc = await opened();
    for (const [w, h, ew, eh] of [[239, 134, 240, 135], [240, 135, 240, 135], [241, 136, 241, 136], [1279, 799, 1279, 799], [1280, 800, 1280, 800], [1281, 801, 1280, 800]]) {
      await svc.setBounds({ x: 100, y: 50, width: w, height: h });
      expect(calls.at(-1), `${w}x${h}`).toMatchObject({ width: ew, height: eh });
    }
  });

  it('non-finite or non-numeric IPC values never reach BaseWindow.setBounds', async () => {
    const svc = await opened();
    const before = { x: 500, y: 300, width: 420, height: 236 };
    await svc.setBounds(before);
    for (const bad of [
      { x: NaN, y: 300, width: 420, height: 236 },
      { x: 500, y: Infinity, width: 420, height: 236 },
      { x: 500, y: 300, width: NaN, height: 236 },
      { x: '500', y: 300, width: 420, height: 236 },
      { x: 500, y: 300, width: 420 },
      null,
    ]) {
      await expect(svc.setBounds(bad as never)).resolves.toBeUndefined();
      for (const c of calls) for (const v of Object.values(c)) expect(Number.isInteger(v), JSON.stringify(bad)).toBe(true);
    }
  });
});
