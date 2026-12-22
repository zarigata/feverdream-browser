import { describe, it, expect } from 'vitest';
import { computeWindowRects, computeLayoutMetrics } from '../src/shared/layout';

const s = { density: 'comfortable' as const, showBookmarksBar: false, sidebarVisible: true, tabLayout: 'horizontal' as const };

describe('measured chrome height + overlay', () => {
  it('measured strip height (titlebar + banner) moves the page down', () => {
    const predicted = computeLayoutMetrics(s).chromeHeight;
    const r = computeWindowRects(1200, 800, s, { chromeHeight: predicted + 28 });
    expect(r.chrome.height).toBe(predicted + 28);
    expect(r.content.y).toBe(predicted + 28);
    expect(r.content.height).toBe(800 - predicted - 28);
    expect(r.overlay).toBe(false);
  });

  it('missing / zero / negative / NaN measurement falls back to prediction', () => {
    const predicted = computeLayoutMetrics(s).chromeHeight;
    for (const bad of [undefined, 0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(computeWindowRects(1200, 800, s, { chromeHeight: bad }).content.y).toBe(predicted);
    }
  });

  it('overlay bottom below/at/above the strip and full-screen backdrops', () => {
    const strip = 116;
    const at = (o: number | 'full') => computeWindowRects(1200, 800, s, { chromeHeight: strip, chromeOverlay: o });
    expect(at(strip - 1)).toMatchObject({ overlay: false, chrome: { height: strip } });
    expect(at(strip)).toMatchObject({ overlay: false, chrome: { height: strip } });
    expect(at(strip + 1)).toMatchObject({ overlay: true, chrome: { height: strip + 1 } });
    expect(at(5000)).toMatchObject({ overlay: true, chrome: { height: 800 } });
    expect(at('full')).toMatchObject({ overlay: true, chrome: { height: 800 } });
    // The page rect never moves for an overlay.
    expect(at('full').content).toEqual(at(0).content);
  });

  it('strip taller than the window is clamped, never negative', () => {
    const r = computeWindowRects(1200, 100, s, { chromeHeight: 400 });
    expect(r.chrome.height).toBe(100);
    expect(r.content.height).toBe(0);
  });
});
