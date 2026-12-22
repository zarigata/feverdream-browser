import { describe, it, expect, vi } from 'vitest';

vi.mock('electron', () => ({ BaseWindow: class {}, WebContentsView: class {}, screen: {}, session: {}, app: { getPath: () => '/tmp' } }));
const { WindowManager } = await import('../src/main/windows');
const { DEFAULT_SETTINGS } = await import('../src/shared/defaults');
const { computeLayoutMetrics } = await import('../src/shared/layout');

type Rect = { x: number; y: number; width: number; height: number };

/** Drives the real setChromeMetrics -> applyLayout path against fake native views. */
function harness(winW = 1200, winH = 800) {
  const calls = { chrome: [] as Rect[], page: [] as Rect[], raised: 0, sent: [] as number[] };
  const view = (sink?: Rect[]) => ({
    setBounds: (r: Rect) => sink?.push(r),
    setVisible: () => undefined,
    webContents: { isDestroyed: () => false, isLoading: () => false, send: (_c: string, h: number) => calls.sent.push(h) },
  });
  const rec = {
    id: 'w1', private: false, findBarOpen: false, railPanelWidth: 0, chromeHeight: 0, chromeOverlay: 0 as number | 'full',
    sentWindowHeight: 0, chromeReady: true, sidebarAppId: null,
    base: { isDestroyed: () => false, getContentSize: () => [winW, winH], contentView: { addChildView: () => void calls.raised++ } },
    chromeView: view(calls.chrome), railView: view(), sidebarView: view(),
  };
  const page = view(calls.page);
  const wm = Object.create(WindowManager.prototype) as InstanceType<typeof WindowManager>;
  Object.assign(wm, {
    records: new Map([['w1', rec]]),
    ctx: { settings: { get: () => DEFAULT_SETTINGS } },
    tabManager: { getActiveTabId: () => 't1', getWindowTabs: () => [{ id: 't1', view: page, isSleeping: false }] },
    isTabDetached: () => false,
  });
  return { wm, rec, calls, last: () => ({ chrome: calls.chrome.at(-1)!, page: calls.page.at(-1)! }) };
}

describe('setChromeMetrics -> native bounds (real path, fake views)', () => {
  it('strip height clamps at 600: 599 / 600 / 601', () => {
    for (const [h, want] of [[599, 599], [600, 600], [601, 600]]) {
      const { wm, last } = harness();
      wm.setChromeMetrics('w1', h, 0);
      expect(last().chrome.height, `h=${h}`).toBe(want);
      expect(last().page.y, `h=${h}`).toBe(want);
      expect(last().page.height, `h=${h}`).toBe(800 - want);
    }
  });

  it('overlay bottom vs strip: -1 / 0 / +1 raises the chrome only when it really extends', () => {
    for (const [o, raised, height] of [[119, 0, 120], [120, 0, 120], [121, 1, 121]]) {
      const { wm, calls, last } = harness();
      wm.setChromeMetrics('w1', 120, o);
      expect([calls.raised, last().chrome.height], `o=${o}`).toEqual([raised, height]);
      expect(last().page.y, `o=${o}`).toBe(120);
    }
  });

  it('overlay vs window bottom: 799 / 800 / 801 and full', () => {
    for (const [o, height] of [[799, 799], [800, 800], [801, 800], ['full', 800]] as const) {
      const { wm, last } = harness();
      wm.setChromeMetrics('w1', 120, o);
      expect(last().chrome.height, `o=${o}`).toBe(height);
    }
  });

  it('garbage input falls back to the predicted strip and never raises', () => {
    const predicted = computeLayoutMetrics(DEFAULT_SETTINGS).chromeHeight;
    for (const [h, o] of [[Number.NaN, Number.NaN], [-5, -5], [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY], [0, 0]]) {
      const { wm, calls, rec, last } = harness();
      rec.chromeHeight = 50; // force a change so applyLayout runs
      wm.setChromeMetrics('w1', h as number, o as number);
      expect([last().chrome.height, last().page.y, calls.raised], `h=${h} o=${o}`).toEqual([predicted, predicted, 0]);
    }
  });

  it('identical repeat reports do no layout work; window height is pushed once', () => {
    const { wm, calls } = harness();
    wm.setChromeMetrics('w1', 120, 0);
    wm.setChromeMetrics('w1', 120, 0);
    wm.setChromeMetrics('w1', 120, 0);
    expect(calls.chrome.length).toBe(1);
    expect(calls.sent).toEqual([800]);
  });

  it('unknown or destroyed window is ignored', () => {
    const { wm, calls, rec } = harness();
    wm.setChromeMetrics('nope', 120, 0);
    rec.base.isDestroyed = () => true;
    wm.setChromeMetrics('w1', 120, 0);
    expect(calls.chrome.length).toBe(0);
  });
});
