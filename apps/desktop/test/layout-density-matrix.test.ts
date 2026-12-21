import { describe, expect, it } from 'vitest';
import { computeLayoutMetrics } from '../src/shared/layout';

const base = { showBookmarksBar: false, sidebarVisible: true, tabLayout: 'horizontal' } as const;

describe('computeLayoutMetrics density matrix', () => {
  it('compact / comfortable / spacious heights', () => {
    expect(computeLayoutMetrics({ ...base, density: 'compact' }).tabStripHeight).toBe(36);
    expect(computeLayoutMetrics({ ...base, density: 'comfortable' }).tabStripHeight).toBe(40);
    expect(computeLayoutMetrics({ ...base, density: 'spacious' }).tabStripHeight).toBe(44);
    expect(computeLayoutMetrics({ ...base, density: 'compact' }).toolbarHeight).toBe(44);
    expect(computeLayoutMetrics({ ...base, density: 'spacious' }).toolbarHeight).toBe(52);
  });
  it('tabLayout compact overrides density', () => {
    const m = computeLayoutMetrics({ ...base, density: 'spacious', tabLayout: 'compact' });
    expect(m.tabStripHeight).toBe(36);
    expect(m.toolbarHeight).toBe(44);
  });
  it('chromeHeight = strips, plus findBarHeight only when open', () => {
    const closed = computeLayoutMetrics({ ...base, density: 'comfortable', showBookmarksBar: true });
    expect(closed.bookmarksBarHeight).toBe(32);
    expect(closed.findBarHeight).toBe(44); // nominal bar height token
    expect(closed.chromeHeight).toBe(closed.tabStripHeight + closed.toolbarHeight + closed.bookmarksBarHeight);
    const open = computeLayoutMetrics({ ...base, density: 'comfortable', showBookmarksBar: true }, { findBarOpen: true });
    expect(open.chromeHeight).toBe(closed.chromeHeight + 44);
    const hidden = computeLayoutMetrics({ ...base, density: 'comfortable', showBookmarksBar: false });
    expect(hidden.bookmarksBarHeight).toBe(0);
  });
  it('unknown density falls back to comfortable heights', () => {
    const m = computeLayoutMetrics({ ...base, density: 'huge' as never });
    expect(m.tabStripHeight).toBe(40);
    expect(m.toolbarHeight).toBe(48);
  });
});
