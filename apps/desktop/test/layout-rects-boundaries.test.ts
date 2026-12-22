import { describe, it, expect } from 'vitest';
import { computeWindowRects, computeLayoutMetrics, RAIL_WIDTH } from '../src/shared/layout';

const base = { density: 'comfortable' as const, showBookmarksBar: false, sidebarVisible: true, tabLayout: 'horizontal' as const };

describe('computeWindowRects: −1/0/+1 boundaries', () => {
  it('density heights: compact 36/44, comfortable 40/48, spacious 44/52', () => {
    expect(computeLayoutMetrics({ ...base, density: 'compact' })).toMatchObject({ tabStripHeight: 36, toolbarHeight: 44 });
    expect(computeLayoutMetrics(base)).toMatchObject({ tabStripHeight: 40, toolbarHeight: 48 });
    expect(computeLayoutMetrics({ ...base, density: 'spacious' })).toMatchObject({ tabStripHeight: 44, toolbarHeight: 52 });
    expect(computeLayoutMetrics({ ...base, tabLayout: 'compact' })).toMatchObject({ tabStripHeight: 36 });
  });

  it('findBar height 44 in metrics always; chrome includes it only when open', () => {
    expect(computeLayoutMetrics(base)).toMatchObject({ findBarHeight: 44, chromeHeight: 88 });
    expect(computeLayoutMetrics(base, { findBarOpen: true })).toMatchObject({ chromeHeight: 132 });
    const closed = computeWindowRects(1200, 800, base);
    expect(closed.findBar).toBeNull();
    expect(closed.content.y).toBe(88);
    const open = computeWindowRects(1200, 800, base, { findBarOpen: true });
    expect(open.findBar).toEqual({ x: RAIL_WIDTH, y: 88, width: 1200 - RAIL_WIDTH, height: 44 });
    expect(open.content.y).toBe(132);
  });

  it('railPanelWidth clamps at windowWidth - railWidth - 280 (boundary −1/0/+1)', () => {
    const maxPanel = 1200 - RAIL_WIDTH - 280; // 864
    expect(computeWindowRects(1200, 800, base, { railPanelWidth: maxPanel - 1 }).rail!.width).toBe(RAIL_WIDTH + maxPanel - 1);
    expect(computeWindowRects(1200, 800, base, { railPanelWidth: maxPanel }).rail!.width).toBe(RAIL_WIDTH + maxPanel);
    expect(computeWindowRects(1200, 800, base, { railPanelWidth: maxPanel + 1 }).rail!.width).toBe(RAIL_WIDTH + maxPanel);
    expect(computeWindowRects(1200, 800, base, { railPanelWidth: -50 }).rail!.width).toBe(RAIL_WIDTH);
    // No sidebar -> no rail at all, panel ignored.
    expect(computeWindowRects(1200, 800, { ...base, sidebarVisible: false }, { railPanelWidth: 400 }).rail).toBeNull();
  });

  it('sidebarApp only when remaining width > 280 (280 blocked, 281 allowed)', () => {
    expect(computeWindowRects(336, 800, base, { sidebarAppOpen: true }).sidebarApp).toBeNull(); // 336-56 = 280
    const app = computeWindowRects(337, 800, base, { sidebarAppOpen: true }).sidebarApp;
    expect(app).not.toBeNull();
    expect(app!.width).toBe(Math.max(280, Math.floor(337 * 0.4))); // 280
    expect(app!.x + app!.width).toBe(337);
  });

  it('degenerate window sizes never produce negative rects', () => {
    for (const [w, h] of [[0, 0], [10, 10], [56, 88], [100, 50]] as const) {
      const r = computeWindowRects(w, h, base, { sidebarAppOpen: true, railPanelWidth: 500, findBarOpen: true });
      for (const rect of [r.chrome, r.content, r.rail, r.sidebarApp, r.findBar]) {
        if (!rect) continue;
        expect(rect.width, `${w}x${h}`).toBeGreaterThanOrEqual(0);
        expect(rect.height, `${w}x${h}`).toBeGreaterThanOrEqual(0);
      }
    }
  });
});
