import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { computeLayoutMetrics, computeWindowRects } from '../src/shared/layout';

// The renderer draws chrome strips at --fd-*-h heights while the main process
// sizes the native views from layout.ts. Any drift clips or gaps the chrome.
const css = readFileSync(
  join(__dirname, '..', 'src', 'renderer', 'styles', 'base.css'),
  'utf8',
);

function cssPx(block: string, token: string): number {
  const m = block.match(new RegExp(`${token}:\\s*(\\d+)px`));
  if (!m) throw new Error(`token ${token} not found in CSS block`);
  return Number(m[1]);
}

function themeBlock(selector: string): string {
  const start = css.indexOf(`[data-density='${selector}']`);
  if (start < 0) throw new Error(`density block ${selector} missing`);
  return css.slice(start, css.indexOf('}', start));
}

const densities = ['compact', 'comfortable', 'spacious'] as const;
const base = { showBookmarksBar: true, sidebarVisible: true, tabLayout: 'horizontal' as const };

describe('layout.ts ↔ base.css height parity', () => {
  it('tab strip, toolbar and bookmarks heights match density tokens', () => {
    for (const density of densities) {
      const block =
        density === 'comfortable'
          ? css.slice(0, css.indexOf("[data-density='compact']"))
          : themeBlock(density);
      const m = computeLayoutMetrics({ ...base, density });
      expect(m.tabStripHeight).toBe(cssPx(block, '--fd-tabstrip-h'));
      expect(m.toolbarHeight).toBe(cssPx(block, '--fd-toolbar-h'));
      expect(m.bookmarksBarHeight).toBe(cssPx(block, '--fd-bookmarks-h'));
      // --fd-findbar-h is never density-overridden: only the base block sets it.
      expect(m.findBarHeight).toBe(
        cssPx(css.slice(0, css.indexOf("[data-density='compact']")), '--fd-findbar-h'),
      );
    }
  });

  it('chromeHeight is the sum of its strips (with and without find bar)', () => {
    for (const density of densities) {
      const closed = computeLayoutMetrics({ ...base, density });
      const open = computeLayoutMetrics({ ...base, density }, { findBarOpen: true });
      const strips = closed.tabStripHeight + closed.toolbarHeight + closed.bookmarksBarHeight;
      expect(closed.chromeHeight).toBe(strips);
      expect(open.chromeHeight).toBe(strips + closed.findBarHeight);
    }
  });

  it('no negative rects at narrow widths', () => {
    for (const w of [0, 100, 335, 337, 800]) {
      const r = computeWindowRects(w, 860, { ...base, density: 'comfortable' }, {
        railPanelWidth: 400,
        sidebarAppOpen: true,
        sidebarAppWidth: 380,
      });
      for (const rect of [r.chrome, r.content, r.rail, r.sidebarApp]) {
        if (rect) {
          expect(rect.width).toBeGreaterThanOrEqual(0);
          expect(rect.height).toBeGreaterThanOrEqual(0);
          expect(rect.x).toBeGreaterThanOrEqual(0);
        }
      }
    }
  });
});
