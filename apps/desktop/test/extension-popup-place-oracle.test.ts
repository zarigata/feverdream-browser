import { describe, it, expect, vi } from 'vitest';

vi.mock('electron', () => ({ BrowserWindow: class {}, screen: {} }));
const { placePopup } = await import('../src/main/extension-popup');

const rng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

describe('placePopup vs invariants (seeded)', () => {
  for (const seed of [5, 77, 4242]) {
    it(`seed ${seed}: 5000 random placements stay on screen and hug the anchor`, () => {
      const r = rng(seed);
      const int = (a: number, b: number) => a + Math.floor(r() * (b - a + 1));
      for (let i = 0; i < 5000; i++) {
        const work = { x: int(-2000, 2000), y: int(0, 40), width: int(200, 3000), height: int(200, 1600) };
        const origin = { x: work.x + int(0, work.width - 100), y: work.y + int(0, work.height - 100) };
        const anchor = { x: int(0, 1500), y: int(0, 200), width: 28, height: 28 };
        const size = { w: int(-10, 1200), h: int(-10, 900) };
        const p = placePopup(anchor, size, origin, work);
        const ctx = JSON.stringify({ seed, i, work, origin, anchor, size, p });
        // On screen, within size clamps.
        expect(p.x, ctx).toBeGreaterThanOrEqual(work.x);
        expect(p.y, ctx).toBeGreaterThanOrEqual(work.y);
        expect(p.x + p.width, ctx).toBeLessThanOrEqual(work.x + work.width);
        expect(p.y + p.height, ctx).toBeLessThanOrEqual(work.y + work.height);
        expect(p.width, ctx).toBe(Math.min(Math.max(size.w, 25), 800, work.width));
        expect(p.height, ctx).toBe(Math.min(Math.max(size.h, 25), 600, work.height));
        // Below the anchor whenever it fits there (boundary: exactly touching the bottom fits).
        const below = origin.y + anchor.y + anchor.height + 4;
        if (below + p.height <= work.y + work.height) expect(p.y, ctx).toBe(below);
        else {
          // Otherwise must not overlap the anchor when above has room.
          const above = origin.y + anchor.y - p.height - 4;
          if (above >= work.y && above + p.height <= work.y + work.height) expect(p.y, ctx).toBe(above);
        }
      }
    });
  }

  it('bottom edge boundary: fits at 0 overflow, flips at +1', () => {
    const work = { x: 0, y: 0, width: 1000, height: 500 };
    const anchor = { x: 900, y: 50, width: 28, height: 28 }; // below = 82
    expect(placePopup(anchor, { w: 300, h: 418 }, { x: 0, y: 0 }, work).y).toBe(82);
    expect(placePopup(anchor, { w: 300, h: 417 }, { x: 0, y: 0 }, work).y).toBe(82);
    expect(placePopup(anchor, { w: 300, h: 419 }, { x: 0, y: 0 }, work).y).toBe(0);
  });
});
