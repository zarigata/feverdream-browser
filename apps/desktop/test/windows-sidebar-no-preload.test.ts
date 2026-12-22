import { describe, it, expect, vi } from 'vitest';

const made: { preload?: string }[] = [];
const sent: string[] = [];
const stub = (): unknown => new Proxy(function () {}, {
  get: (_t, k) => (k === 'then' ? undefined : k === Symbol.toPrimitive ? () => 0 : stub()),
  apply: () => stub(),
});
vi.mock('electron', () => {
  class WebContentsView {
    webContents: unknown;
    constructor(opts: { webPreferences: { preload?: string } }) {
      made.push({ preload: opts.webPreferences.preload });
      const idx = made.length - 1;
      this.webContents = new Proxy({}, {
        get: (_t, k) => {
          if (k === 'isDestroyed') return () => false;
          if (k === 'send') return (ch: string) => void sent.push(`${idx}:${ch}`);
          if (k === 'loadURL') return async () => undefined;
          if (k === 'id') return 100 + idx;
          return stub();
        },
      });
    }
    setBackgroundColor() {}
    setBounds() {}
    setVisible() {}
    getBounds() { return { x: 0, y: 0, width: 0, height: 0 }; }
  }
  class BaseWindow {
    contentView = { addChildView: () => undefined, removeChildView: () => undefined };
    on() {}
    once() {}
    isDestroyed() { return false; }
    getContentSize() { return [1200, 800]; }
    getBounds() { return { x: 0, y: 0, width: 1200, height: 800 }; }
    isMaximized() { return false; }
    isFullScreen() { return false; }
    setTitle() {}
  }
  return { BaseWindow, WebContentsView, screen: { getAllDisplays: () => [], getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1440, height: 900 } }) }, session: stub(), protocol: stub(), net: stub(), app: stub() };
});
vi.mock('../src/main/protocol', () => ({ ensureProtocolForSession: () => undefined }));

const { WindowManager } = await import('../src/main/windows');

describe('sidebar app view isolation', () => {
  it('chrome and rail get the preload; the sidebar view gets none and receives no broadcasts', async () => {
    const wm = Object.create(WindowManager.prototype) as InstanceType<typeof WindowManager>;
    Object.assign(wm, {
      records: new Map(), detached: new Set(), preloadPath: '/dist/main/chrome.cjs',
      paths: { chromeUrl: () => 'feverdream://internal/index.html?chrome=1', railUrl: () => 'feverdream://internal/index.html?rail=1' },
      ctx: { settings: { get: () => ({}) }, bus: { emit: () => undefined } },
      windowStateFile: { get: () => ({ width: 1320, height: 860 }), set: () => undefined },
      tabManager: new Proxy({}, { get: (_t, k) => (k === 'allTabs' || k === 'getWindowTabs' ? () => [] : async () => []) }),
    });
    try {
      await wm.create();
    } catch {
      /* later setup may need more fakes; the views are created first */
    }
    expect(made.map((m) => m.preload)).toEqual(['/dist/main/chrome.cjs', '/dist/main/chrome.cjs', undefined]);
    const rec = [...(wm as unknown as { records: Map<string, { sidebarAppId: string | null }> }).records.values()][0];
    rec.sidebarAppId = 'app1';
    sent.length = 0;
    wm.broadcast('tabs:changed', {});
    expect(sent.map((s) => s.split(':')[0]).sort()).toEqual(['0', '1']);
  });
});
