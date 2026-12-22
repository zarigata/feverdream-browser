// Deterministic layout math shared by the main process (positions the
// WebContentsViews) and the renderer (draws chrome/rail views at the same size).
import type { Settings } from './types';

export const RAIL_WIDTH = 56;

export interface LayoutMetrics {
  tabStripHeight: number;
  toolbarHeight: number;
  bookmarksBarHeight: number;
  chromeHeight: number;
  railWidth: number;
  findBarHeight: number;
  findBarWidth: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function computeLayoutMetrics(
  settings: Pick<Settings, 'density' | 'showBookmarksBar' | 'sidebarVisible' | 'tabLayout'>,
  opts: { findBarOpen?: boolean } = {},
): LayoutMetrics {
  // Must match --fd-tabstrip-h in base.css ([data-density] blocks): the
  // renderer draws the strip at that height inside this native view.
  const compact = settings.density === 'compact' || settings.tabLayout === 'compact';
  const tabStripHeight = compact ? 36 : settings.density === 'spacious' ? 44 : 40;
  const toolbarHeight = compact ? 44 : settings.density === 'spacious' ? 52 : 48;
  const bookmarksBarHeight = settings.showBookmarksBar ? (compact ? 28 : settings.density === 'spacious' ? 36 : 32) : 0;
  const findBarHeight = opts.findBarOpen ? 44 : 0;
  return {
    tabStripHeight,
    toolbarHeight,
    bookmarksBarHeight,
    chromeHeight: tabStripHeight + toolbarHeight + bookmarksBarHeight + findBarHeight,
    railWidth: settings.sidebarVisible ? RAIL_WIDTH : 0,
    findBarHeight: 44,
    findBarWidth: 460,
  };
}

export function computeWindowRects(
  windowWidth: number,
  windowHeight: number,
  settings: Pick<Settings, 'density' | 'showBookmarksBar' | 'sidebarVisible' | 'tabLayout'>,
  opts: {
    sidebarAppOpen?: boolean;
    sidebarAppWidth?: number;
    findBarOpen?: boolean;
    railPanelWidth?: number;
    /** Strip height measured by the chrome renderer; overrides the predicted metrics. */
    chromeHeight?: number;
    /** Popover/menu extent below the strip: a bottom edge in px, or 'full' for modal backdrops. */
    chromeOverlay?: number | 'full';
  } = {},
): {
  metrics: LayoutMetrics;
  chrome: Rect;
  rail: Rect | null;
  content: Rect;
  sidebarApp: Rect | null;
  findBar: Rect | null;
  /** True when the chrome view currently extends over the page. */
  overlay: boolean;
} {
  const findBarOpen = !!opts.findBarOpen;
  const m = computeLayoutMetrics(settings, { findBarOpen });
  // When a rail flyout (Media Hub, Quick mods, Add app, active sidebar app) is
  // open, the rail WebContentsView grows into a drawer so the flyout is not
  // clipped by the 56px strip. The chrome/content views shift right to make
  // room; the rail strip itself stays 56px wide.
  const railPanelWidth = m.railWidth > 0 ? Math.max(0, Math.min(Math.round(opts.railPanelWidth ?? 0), Math.max(0, windowWidth - m.railWidth - 280))) : 0;
  const rail: Rect | null = m.railWidth > 0 ? { x: 0, y: 0, width: m.railWidth + railPanelWidth, height: windowHeight } : null;
  const left = m.railWidth + railPanelWidth;
  const measured = opts.chromeHeight;
  const stripHeight = Math.min(Math.max(0, windowHeight), measured !== undefined && Number.isFinite(measured) && measured > 0 ? Math.round(measured) : m.chromeHeight);
  // While a popover is open the chrome view grows over the page (and is
  // raised above it) so the popover is not clipped; the page keeps its rect.
  const overlay = opts.chromeOverlay;
  const overlayBottom = overlay === 'full' ? windowHeight : typeof overlay === 'number' && Number.isFinite(overlay) ? Math.round(overlay) : 0;
  const chromeRectHeight = Math.min(Math.max(0, windowHeight), Math.max(stripHeight, overlayBottom));
  const chrome: Rect = { x: left, y: 0, width: Math.max(0, windowWidth - left), height: chromeRectHeight };
  const belowY = stripHeight;
  const belowH = Math.max(0, windowHeight - belowY);

  let sidebarApp: Rect | null = null;
  let contentWidth = windowWidth - left;
  if (opts.sidebarAppOpen && left > 0 && windowWidth - left > 280) {
    const w = Math.min(opts.sidebarAppWidth ?? 380, Math.max(280, Math.floor(windowWidth * 0.4)));
    sidebarApp = { x: windowWidth - w, y: belowY, width: w, height: belowH };
    contentWidth = Math.max(0, windowWidth - left - w);
  }
  const content: Rect = { x: left, y: belowY, width: Math.max(0, contentWidth), height: belowH };

  // The find bar is rendered inside the chrome view as an extra strip directly
  // above the content area (no overlapping WebContentsView needed).
  const findBar: Rect | null = findBarOpen ? { x: left, y: belowY - m.findBarHeight, width: Math.max(0, windowWidth - left), height: m.findBarHeight } : null;
  return { metrics: m, chrome, rail, content, sidebarApp, findBar, overlay: chromeRectHeight > stripHeight };
}
