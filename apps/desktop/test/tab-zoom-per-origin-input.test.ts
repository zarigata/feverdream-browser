import { describe, it, expect, vi } from 'vitest';
import { EventEmitter } from 'node:events';

/* Fake WebContents modelling Chromium's per-origin zoom map, as observed in a
   real Electron 45.5.0 run: set 1.5 on A -> same-origin tab also 1.5; nav to B -> 1; back to A -> 1.5. */
const hostZoom = new Map<string, number>();
const allWc: FakeWc[] = [];
const origin = (u: string) => { try { return new URL(u).origin; } catch { return u; } };
class FakeWc extends EventEmitter {
  url = 'about:blank';
  zoomCalls: number[] = [];
  getZoomFactor() { return hostZoom.get(origin(this.url)) ?? 1; }
  setZoomFactor(z: number) { this.zoomCalls.push(z); hostZoom.set(origin(this.url), z); }
  navigate(u: string) { this.url = u; this.emit('did-navigate', {}, u); }
  isDestroyed() { return false; }
  getURL() { return this.url; }
  loadURL() { return Promise.resolve(); }
}
function fakeWc() {
  const wc = new FakeWc();
  allWc.push(wc);
  return new Proxy(wc, { get: (t, k) => (k in t ? (t as never)[k] : k === 'session' ? {} : k === 'navigationHistory' ? { canGoBack: () => false, canGoForward: () => false } : () => undefined) });
}
vi.mock('electron', () => ({
  WebContentsView: class { webContents = fakeWc(); setBackgroundColor() {} setVisible() {} setBounds() {} },
  shell: { openExternal: async () => undefined }, session: {}, app: { getPath: () => '/tmp' },
}));
vi.mock('../src/main/logger', () => ({ log: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
vi.mock('../src/main/protocol', () => ({ ensureProtocolForSession: () => undefined }));
const { Tab } = await import('../src/main/tab');

const ctx = { settings: { get: () => ({ spellcheck: false, backgroundThrottling: false }) }, windows: { broadcast() {} }, history: { add() {}, updateTitle() {} }, favicons: {}, bus: { emit() {} }, shields: {} };
function newTab() {
  const tab = new Tab({ windowId: 'w1', partition: 'persist:t', isPrivate: true, url: 'about:blank', preloadPath: '', ctx: ctx as never, internalUrlFor: () => '', openExternal: () => undefined, onOpenInNewTab: () => undefined, onFindRequest: () => undefined, onDownloadRequest: () => undefined } as never);
  return { tab, wc: allWc.at(-1)! };
}
const mod = process.platform === 'darwin' ? { meta: true, control: false } : { meta: false, control: true };
const key = (wc: FakeWc, k: string) => { const ev = { prevented: false, preventDefault() { this.prevented = true; } }; wc.emit('before-input-event', ev, { type: 'keyDown', key: k, shift: false, alt: false, ...mod }); return ev.prevented; };

describe('real Tab key input -> zoom state under per-origin zoom (variation 60)', () => {
  it('cross-origin nav resyncs; the next zoom step starts from the page\'s real zoom', () => {
    hostZoom.clear();
    const { tab, wc } = newTab();
    wc.navigate('https://a.example/');
    expect(key(wc, '=')).toBe(true);
    expect(key(wc, '=')).toBe(true);
    expect(tab.zoomFactor).toBe(1.25);
    wc.navigate('https://b.example/');
    expect(tab.zoomFactor, 'B has its own (default) zoom').toBe(1);
    key(wc, '=');
    expect(wc.zoomCalls.at(-1), 'step from 1 on B, not from stale 1.25').toBe(1.1);
    wc.navigate('https://a.example/page2');
    expect(tab.zoomFactor, 'A remembered').toBe(1.25);
  });

  it('frames -1/0/+1 around another same-origin tab zooming', () => {
    hostZoom.clear();
    const t1 = newTab(); const t2 = newTab();
    t1.wc.navigate('https://shared.example/'); t2.wc.navigate('https://shared.example/x');
    expect(t2.tab.zoomFactor, 'frame -1').toBe(1);
    key(t1.wc, '='); key(t1.wc, '='); key(t1.wc, '=');
    expect(t1.tab.zoomFactor, 'frame 0: t1 at 1.5').toBe(1.5);
    key(t2.wc, '-');
    expect(t2.wc.zoomCalls.at(-1), 'frame +1: t2 steps down from the shared 1.5 to 1.25').toBe(1.25);
    expect(key(t2.wc, '0')).toBe(true);
    expect(t2.tab.zoomFactor).toBe(1);
  });

  it('non-zoom keys and keyUp leave zoom untouched', () => {
    hostZoom.clear();
    const { tab, wc } = newTab();
    wc.navigate('https://c.example/');
    expect(key(wc, 'x')).toBe(false);
    const ev = { preventDefault: vi.fn() };
    wc.emit('before-input-event', ev, { type: 'keyUp', key: '=', shift: false, alt: false, ...mod });
    expect(ev.preventDefault).not.toHaveBeenCalled();
    expect(tab.zoomFactor).toBe(1);
    expect(wc.zoomCalls).toEqual([]);
  });
});
