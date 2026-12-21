import { describe, expect, it } from 'vitest';
import { computeWindowRects, computeLayoutMetrics } from '../src/shared/layout';

const S = (over: Record<string, unknown> = {}) => ({ density: 'comfortable', showBookmarksBar: true, sidebarVisible: true, tabLayout: 'horizontal', ...over }) as never;

describe('layout boundaries', () => {
  it('spacious metrics match CSS variables', () => {
    const m = computeLayoutMetrics(S({ density: 'spacious' }));
    expect([m.tabStripHeight, m.toolbarHeight, m.bookmarksBarHeight]).toEqual([44, 52, 36]);
  });
  it('tabLayout compact forces compact heights', () => {
    const m = computeLayoutMetrics(S({ tabLayout: 'compact' }));
    expect([m.tabStripHeight, m.toolbarHeight, m.bookmarksBarHeight]).toEqual([36, 44, 28]);
  });
  it('sidebarApp suppressed when content area <= 280px', () => {
    const r = computeWindowRects(300, 600, S(), { sidebarAppOpen: true });
    expect(r.sidebarApp).toBeNull();
    expect(r.content.width).toBeGreaterThanOrEqual(0);
  });
  it('railPanelWidth is clamped to leave 280px of content', () => {
    const r = computeWindowRects(800, 600, S(), { railPanelWidth: 9999 });
    expect(r.content.width).toBe(280);
  });
  it('rail hidden: chrome starts at x=0', () => {
    const r = computeWindowRects(800, 600, S({ sidebarVisible: false }));
    expect(r.rail).toBeNull();
    expect(r.chrome.x).toBe(0);
  });
});
