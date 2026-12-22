import { describe, it, expect, vi } from 'vitest';
import { EventEmitter } from 'node:events';

/* Harness copied from tab-error-page-back-history. History as observed in a real Electron 45.5.0 run: A -> dead URL commits a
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

// Real app (variation 100): navigate /slow2 from Page B, then stop before it commits.
// The tab kept reporting /slow2 while Page B was still on screen.
describe('stopped or aborted navigation: tab URL returns to the committed page (variation 100)', () => {
  it('optimistic URL, stop before commit -> committed URL and its security', async () => {
    const { tab, wc } = newTab();
    wc.commit('https://b.example/');
    await flush();
    tab.url = 'http://slow.example/never';
    tab.security = 'insecure';
    wc.emit('did-stop-loading');
    expect([tab.url, tab.security]).toEqual(['https://b.example/', 'secure']);
  });

  it('internal page underneath maps back to its logical URL', async () => {
    const { tab, wc } = newTab();
    wc.commit(doc('feverdream://history'));
    await flush();
    tab.url = 'https://slow.example/';
    wc.emit('did-stop-loading');
    expect(tab.url).toBe('feverdream://history');
  });

  it('nothing committed yet: optimistic URL is kept', () => {
    const { tab, wc } = newTab();
    tab.url = 'https://first.example/';
    wc.emit('did-stop-loading');
    expect(tab.url).toBe('https://first.example/');
  });

  it('a normal finished load is unchanged, and the error page flow is untouched', async () => {
    const { tab, wc } = newTab();
    wc.commit('https://a.example/x');
    await flush();
    wc.emit('did-stop-loading');
    expect(tab.url).toBe('https://a.example/x');
    wc.fail('http://127.0.0.1:9/gone');
    await flush();
    wc.emit('did-stop-loading');
    expect(tab.url.startsWith('feverdream://error')).toBe(true);
  });
});
