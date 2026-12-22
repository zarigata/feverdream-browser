import { describe, it, expect, vi } from 'vitest';
import { EventEmitter } from 'node:events';

/* History as observed in a real Electron 45.5.0 run: A -> dead URL commits a
   Chromium error entry [A, dead] (active 1); our error document then commits as a
   third entry and fires did-navigate. Back from it used to land on `dead` and re-fail. */
const allWc: FakeWc[] = [];
class FakeWc extends EventEmitter {
  entries: string[] = [];
  active = -1;
  navigationHistory = {
    canGoBack: () => this.active > 0,
    canGoForward: () => this.active < this.entries.length - 1,
    getActiveIndex: () => this.active,
    getEntryAtIndex: (i: number) => (i >= 0 && i < this.entries.length ? { url: this.entries[i], title: '' } : null),
    removeEntryAtIndex: (i: number) => {
      if (i === this.active || i < 0 || i >= this.entries.length) return false;
      this.entries.splice(i, 1);
      if (i < this.active) this.active--;
      return true;
    },
  };
  commit(u: string) { this.entries = this.entries.slice(0, this.active + 1); this.entries.push(u); this.active++; this.emit('did-navigate', {}, u); }
  fail(u: string) { this.commit(u); this.emit('did-fail-load', {}, -102, 'ERR_CONNECTION_REFUSED', u, true); }
  isDestroyed() { return false; }
  getURL() { return this.entries[this.active] ?? ''; }
  loadURL(u: string) { this.commit(u); return Promise.resolve(); }
  getZoomFactor() { return 1; }
}
function fakeWc() {
  const wc = new FakeWc();
  allWc.push(wc);
  return new Proxy(wc, { get: (t, k) => (k in t ? (t as never)[k] : k === 'session' ? {} : () => undefined) });
}
vi.mock('electron', () => ({
  WebContentsView: class { webContents = fakeWc(); setBackgroundColor() {} setVisible() {} setBounds() {} },
  shell: { openExternal: async () => undefined }, session: {}, app: { getPath: () => '/tmp' },
}));
vi.mock('../src/main/logger', () => ({ log: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
vi.mock('../src/main/protocol', () => ({ ensureProtocolForSession: () => undefined }));
const { Tab } = await import('../src/main/tab');

const doc = (u: string) => `feverdream://internal/index.internal.html?url=${encodeURIComponent(u)}&windowId=w1`;
const ctx = { settings: { get: () => ({ spellcheck: false, backgroundThrottling: false }) }, windows: { broadcast() {}, getInternalDocumentUrl: doc }, history: { add() {}, updateTitle() {} }, favicons: {}, bus: { emit() {} }, shields: {} };
function newTab() {
  const tab = new Tab({ windowId: 'w1', partition: 'persist:t', isPrivate: true, url: 'about:blank', preloadPath: '', ctx: ctx as never, internalUrlFor: () => '', openExternal: () => undefined, onOpenInNewTab: () => undefined, onFindRequest: () => undefined, onDownloadRequest: () => undefined } as never);
  const wc = allWc.at(-1)!;
  wc.entries = [];
  wc.active = -1;
  return { tab, wc };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('error page history: Back skips the failed entry (variation 74)', () => {
  it('A -> dead: history becomes [A, error page]; Back target is A', async () => {
    const { wc } = newTab();
    wc.commit('https://a.example/');
    wc.fail('http://127.0.0.1:9/gone');
    await flush();
    expect(wc.entries.map((u) => (u.startsWith('feverdream://internal') ? 'ERROR' : u))).toEqual(['https://a.example/', 'ERROR']);
    expect(wc.navigationHistory.getEntryAtIndex(wc.active - 1)?.url).toBe('https://a.example/');
  });

  it('a restored tab that fails first has no Back target left', async () => {
    const { wc } = newTab();
    wc.fail('https://down.example/');
    await flush();
    expect(wc.entries.length).toBe(1);
    expect(wc.navigationHistory.canGoBack()).toBe(false);
  });

  it('two failures in a row, and ordinary navigations, never remove a real page', async () => {
    const { wc } = newTab();
    wc.commit('https://a.example/');
    wc.commit('https://b.example/');
    wc.fail('https://down1.example/');
    await flush();
    wc.fail('https://down2.example/');
    await flush();
    wc.commit('https://c.example/');
    expect(wc.entries.map((u) => (u.startsWith('feverdream://internal') ? 'ERROR' : u))).toEqual(['https://a.example/', 'https://b.example/', 'ERROR', 'ERROR', 'https://c.example/']);
  });
  it('repeated failing "Try again" does not stack error pages; a different failure is kept (variation 76)', async () => {
    const { wc } = newTab();
    wc.commit('https://a.example/');
    for (let k = 0; k < 4; k++) { wc.fail('https://down.example/'); await flush(); }
    const tag = (u: string) => (u.startsWith('feverdream://internal') ? (u.includes('down2') ? 'ERR2' : 'ERR') : u);
    expect(wc.entries.map(tag)).toEqual(['https://a.example/', 'ERR']);
    wc.fail('https://down2.example/');
    await flush();
    expect(wc.entries.map(tag)).toEqual(['https://a.example/', 'ERR', 'ERR2']);
    expect(wc.active).toBe(2);
  });
});

