import { describe, it, expect } from 'vitest';
import { computeLayoutMetrics, computeWindowRects } from '../src/shared/layout';
import type { Settings } from '../src/shared/types';

const base = { density: 'comfortable', showBookmarksBar: true, sidebarVisible: true, tabLayout: 'horizontal' } as Pick<Settings, 'density' | 'showBookmarksBar' | 'sidebarVisible' | 'tabLayout'>;

describe('computeLayoutMetrics density heights', () => {
  it('comfortable: 40 + 48 + 32 = 120', () => {
    expect(computeLayoutMetrics(base).chromeHeight).toBe(120);
  });
  it('compact: 36 + 44 + 28 = 108; spacious: 44 + 52 + 36 = 132', () => {
    expect(computeLayoutMetrics({ ...base, density: 'compact' }).chromeHeight).toBe(108);
    expect(computeLayoutMetrics({ ...base, density: 'spacious' }).chromeHeight).toBe(132);
  });
  it('tabLayout compact forces compact strip heights', () => {
    const m = computeLayoutMetrics({ ...base, tabLayout: 'compact' });
    expect(m.tabStripHeight).toBe(36);
    expect(m.toolbarHeight).toBe(44);
  });
  it('bookmarks bar off removes its height', () => {
    expect(computeLayoutMetrics({ ...base, showBookmarksBar: false }).chromeHeight).toBe(88);
  });
  it('find bar adds 44 to chrome height', () => {
    expect(computeLayoutMetrics(base, { findBarOpen: true }).chromeHeight).toBe(164);
    expect(computeLayoutMetrics(base).chromeHeight).toBe(120);
  });
});

describe('computeWindowRects rail panel cap (windowWidth - railWidth - 280)', () => {
  it('rail panel clamps at the cap: 1000px window, cap 664', () => {
    const r = computeWindowRects(1000, 800, base, { railPanelWidth: 10_000 });
    expect(r.rail).toEqual({ x: 0, y: 0, width: 56 + 664, height: 800 });
    expect(r.chrome.x).toBe(720);
    expect(r.content.x).toBe(720);
  });
  it('cap boundary: railPanelWidth 663 stays, 664 stays, 665 clamps to 664', () => {
    expect(computeWindowRects(1000, 800, base, { railPanelWidth: 663 }).rail!.width).toBe(56 + 663);
    expect(computeWindowRects(1000, 800, base, { railPanelWidth: 664 }).rail!.width).toBe(56 + 664);
    expect(computeWindowRects(1000, 800, base, { railPanelWidth: 665 }).rail!.width).toBe(56 + 664);
  });
  it('negative and fractional rail panel widths clamp/floor to >= 0', () => {
    expect(computeWindowRects(1000, 800, base, { railPanelWidth: -10 }).rail!.width).toBe(56);
    expect(computeWindowRects(1000, 800, base, { railPanelWidth: 10.9 }).rail!.width).toBe(67);
  });
  it('hidden rail ignores panel width and yields no rail rect', () => {
    const r = computeWindowRects(1000, 800, { ...base, sidebarVisible: false }, { railPanelWidth: 500 });
    expect(r.rail).toBeNull();
    expect(r.chrome.x).toBe(0);
  });
});

describe('computeWindowRects sidebar app (> 280px of remaining width)', () => {
  it('opens when remaining width is 281, not when 280', () => {
    // left = 56, so windowWidth 337 -> 281 remaining; 336 -> 280 remaining.
    expect(computeWindowRects(337, 800, base, { sidebarAppOpen: true }).sidebarApp).not.toBeNull();
    expect(computeWindowRects(336, 800, base, { sidebarAppOpen: true }).sidebarApp).toBeNull();
  });
  it('width is min(380, max(280, floor(40% of window)))', () => {
    const r = computeWindowRects(1000, 800, base, { sidebarAppOpen: true });
    expect(r.sidebarApp!.width).toBe(380);
    expect(r.sidebarApp!.x).toBe(620);
    expect(r.content.width).toBe(1000 - 56 - 380);
    const small = computeWindowRects(500, 800, base, { sidebarAppOpen: true });
    expect(small.sidebarApp!.width).toBe(280);
  });
  it('closed sidebar app leaves content full width', () => {
    const r = computeWindowRects(1000, 800, base, { sidebarAppOpen: false });
    expect(r.sidebarApp).toBeNull();
    expect(r.content.width).toBe(1000 - 56);
  });
});

describe('computeWindowRects degenerate sizes', () => {
  it('window narrower than chrome height: content height floors at 0', () => {
    const r = computeWindowRects(1000, 50, base);
    expect(r.content.height).toBe(0);
    expect(r.chrome.height).toBe(120);
  });
  it('find bar rect sits above content when open, null when closed', () => {
    // With the find bar open, chrome height is 164 and the bar occupies the
    // last 44px of it: y = 164 - 44 = 120.
    expect(computeWindowRects(1000, 800, base, { findBarOpen: true }).findBar).toEqual({ x: 56, y: 120, width: 944, height: 44 });
    expect(computeWindowRects(1000, 800, base, { findBarOpen: false }).findBar).toBeNull();
  });
});
