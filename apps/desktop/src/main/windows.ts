// Window management on top of Electron's BaseWindow + WebContentsView.
//
// Layout (see shared/layout.ts):
//   ┌──────────────────────────────────────────────────────────┐
//   │ rail │ chrome view: tab strip + toolbar + bookmarks bar  │
//   │ view │ (and find bar strip when open)                   │
//   │      ├──────────────────────────────┬───────────────────┤
//   │      │ active tab WebContentsView   │ sidebar app view  │
//   └──────┴──────────────────────────────┴───────────────────┘
import { BaseWindow, WebContentsView, screen, session } from 'electron';
import { randomUUID } from 'node:crypto';
import type { WindowState } from '../shared/types';
import { computeWindowRects } from '../shared/layout';
import { isInternalUrl, parseInternalUrl } from '../shared/url';
import type { AppContext, WindowManagerContract } from './contracts';
import { TabManager } from './tabs';
import { IPC } from '../shared/ipc';
import { StateFile } from './state';
import { log } from './logger';
import { ensureProtocolForSession, type RendererPaths } from './protocol';

export interface BrowserWindowRecord {
  id: string;
  base: BaseWindow;
  private: boolean;
  partition: string;
  chromeView: WebContentsView;
  railView: WebContentsView;
  sidebarView: WebContentsView;
  findBarOpen: boolean;
  railPanelWidth: number;
  /** Strip height reported by the chrome renderer (0 until first report). */
  chromeHeight: number;
  chromeOverlay: number | 'full';
  /** Last window height pushed to the chrome renderer (caps popover heights). */
  sentWindowHeight: number;
  chromeReady: boolean;
  sidebarAppId: string | null;
  boundsTimer: NodeJS.Timeout | null;
}

interface PersistedWindowState {
  x?: number;
  y?: number;
  width: number;
  height: number;
}

/** Restore uses the same floor, or a window the user shrank comes back larger. */
const MIN_WIDTH = 760;
const MIN_HEIGHT = 480;

export class WindowManager implements WindowManagerContract {
  readonly records = new Map<string, BrowserWindowRecord>();
  private readonly tabManager: TabManager;
  private focusedWindowId: string | null = null;
  private readonly windowStateFile: StateFile<PersistedWindowState>;
  private readonly paths: RendererPaths;
  private readonly preloadPath: string;
  private readonly ctx: AppContext;
  private isQuitting = false;

  constructor(ctx: AppContext, paths: RendererPaths, preloadPath: string, windowStatePath: string) {
    this.ctx = ctx;
    this.paths = paths;
    this.preloadPath = preloadPath;
    this.windowStateFile = new StateFile<PersistedWindowState>(windowStatePath, { width: 1320, height: 860 });
    this.tabManager = new TabManager(ctx, this);
    ctx.windows = this;
    ctx.tabs = this.tabManager;
  }

  setQuitting(v: boolean): void {
    this.isQuitting = v;
  }

  isQuittingApp(): boolean {
    return this.isQuitting;
  }

  getTabManager(): TabManager {
    return this.tabManager;
  }

  hasWindows(): boolean {
    return this.records.size > 0;
  }

  getBaseWindow(windowId: string): BaseWindow | null {
    const rec = this.records.get(windowId);
    if (!rec || rec.base.isDestroyed()) return null;
    return rec.base;
  }

  /* ------------------------- renderer/path helpers ----------------------- */

  getInternalDocumentUrl(url: string, windowId?: string): string | null {
    const parsed = parseInternalUrl(url);
    if (!parsed || parsed.isAsset) return null;
    const wid = windowId ?? this.focusedWindowId ?? '';
    // Keep the logical hash (e.g. feverdream://settings#shields): parseInternalUrl
    // strips it into `u.hash`, which would otherwise be lost when rebuilding the
    // shell document URL and deep links like Settings sections would not open.
    let hash = '';
    try {
      hash = new URL(url).hash;
    } catch {
      /* ignore malformed URL */
    }
    return this.paths.internalUrl(`feverdream://${parsed.page}${parsed.query.toString() ? `?${parsed.query.toString()}` : ''}${hash}`, wid);
  }

  /* ------------------------------ windows ------------------------------- */

  private initialBounds(): { x?: number; y?: number; width: number; height: number } {
    const saved = this.windowStateFile.get() as Partial<Record<keyof PersistedWindowState, unknown>> | null;
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : undefined);
    const width = Math.max(MIN_WIDTH, num(saved?.width) || 1320);
    const height = Math.max(MIN_HEIGHT, num(saved?.height) || 860);
    const x = num(saved?.x);
    const y = num(saved?.y);
    if (x !== undefined && y !== undefined) {
      const display = screen.getAllDisplays().find((d) => {
        const a = d.workArea;
        return x + 120 > a.x && x < a.x + a.width - 120 && y + 80 > a.y && y < a.y + a.height - 80;
      });
      if (display) return { x, y, width: Math.min(width, display.workArea.width), height: Math.min(height, display.workArea.height) };
    }
    const primary = screen.getPrimaryDisplay().workArea;
    return { width: Math.min(width, primary.width), height: Math.min(height, primary.height) };
  }

  async create(opts?: { private?: boolean; url?: string }): Promise<string> {
    const isPrivate = !!opts?.private;
    const id = randomUUID();
    const partition = isPrivate ? `private:${id}` : 'persist:feverdream';
    const bounds = this.initialBounds();

    const base = new BaseWindow({
      ...bounds,
      minWidth: MIN_WIDTH,
      minHeight: MIN_HEIGHT,
      title: isPrivate ? 'FeverDream (Private)' : 'FeverDream',
      backgroundColor: '#141415',
      show: false,
      // macOS keeps the native hiddenInset titlebar so traffic lights sit in
      // their usual top-left position; Windows / Linux use a frameless window
      // so the renderer can paint its own titlebar with platform-appropriate
      // minimize / maximize / close buttons on the right.
      titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'hidden',
      frame: process.platform === 'darwin',
      trafficLightPosition: process.platform === 'darwin' ? { x: 14, y: 13 } : undefined,
      autoHideMenuBar: process.platform !== 'darwin',
    });

    const makeView = (preload: string | undefined) => {
      const view = new WebContentsView({
        webPreferences: {
          preload,
          partition: 'persist:feverdream',
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          spellcheck: false,
        },
      });
      // The feverdream:// scheme carries the UI bundle, so every view (including
      // private windows, which use their own partition) needs the handler wired.
      ensureProtocolForSession(view.webContents.session);
      return view;
    };
    const chromeView = makeView(this.preloadPath);
    const railView = makeView(this.preloadPath);
    // Sidebar apps are third-party sites: no preload, so no privileged API
    // and no browser events, whatever URL they navigate themselves to.
    const sidebarView = makeView(undefined);
    chromeView.setBackgroundColor('#00000000');
    railView.setBackgroundColor('#141415');
    sidebarView.setBackgroundColor('#141415');

    const rec: BrowserWindowRecord = {
      id,
      base,
      private: isPrivate,
      partition,
      chromeView,
      railView,
      sidebarView,
      findBarOpen: false,
      railPanelWidth: 0,
      chromeHeight: 0,
      chromeOverlay: 0,
      sentWindowHeight: 0,
      chromeReady: false,
      sidebarAppId: null,
      boundsTimer: null,
    };
    this.records.set(id, rec);
    this.focusedWindowId = id;

    base.contentView.addChildView(chromeView);
    base.contentView.addChildView(railView);
    base.contentView.addChildView(sidebarView);
    chromeView.setVisible(false);
    railView.setVisible(false);
    sidebarView.setVisible(false);

    this.wireWindowEvents(rec);

    const initialUrl = opts?.url && opts.url.trim() ? opts.url.trim() : this.startupUrl();
    await this.tabManager.create(id, { url: initialUrl, active: true, private: isPrivate });

    // Load chrome/rail after the first tab exists so they can query state.
    // A reload loses the pushed window height, so resend after every load.
    chromeView.webContents.on('did-finish-load', () => void (rec.sentWindowHeight = 0));
    chromeView.webContents.once('did-finish-load', () => {
      rec.chromeReady = true;
      this.applyLayout(id);
      this.syncWindowState(id);
    });
    void chromeView.webContents.loadURL(this.paths.chromeUrl(id)).catch((err) => log.error('chrome load failed', err));
    void railView.webContents.loadURL(this.paths.railUrl(id)).catch((err) => log.error('rail load failed', err));

    const show = () => {
      if (base.isDestroyed()) return;
      if (!base.isVisible()) base.show();
      this.applyLayout(id);
    };
    chromeView.webContents.once('did-finish-load', show);
    setTimeout(show, 1200);

    // Private windows use their own `private:<id>` partition. Wire the
    // feverdream:// handler, shields and permissions there once, before its
    // views navigate to internal pages (newtab etc.). chromeView/railView are
    // always created on `persist:feverdream`, so the session read from them
    // would be the normal session — resolve the private partition explicitly.
    if (isPrivate) {
      try {
        const ses = session.fromPartition(partition);
        if (!(ses as unknown as { __fdWired?: boolean }).__fdWired) {
          (ses as unknown as { __fdWired?: boolean }).__fdWired = true;
          ensureProtocolForSession(ses);
          const hardened = (this.ctx as unknown as { hardenSession?: (s: Electron.Session) => void }).hardenSession;
          hardened?.(ses);
          this.ctx.shields?.attachSession(ses, 'private');
        }
      } catch (err) {
        log.warn('private session wiring failed', (err as Error).message);
      }
    }

    this.ctx.bus.emit('window:created', { windowId: id });
    log.debug('window created', id, isPrivate ? '(private)' : '');
    return id;
  }

  private startupUrl(): string {
    const settings = this.ctx.settings.get();
    if (settings.startupMode === 'homepage' && settings.homepage) return settings.homepage;
    if (settings.newTabUrl) return settings.newTabUrl;
    return 'feverdream://newtab';
  }

  private wireWindowEvents(rec: BrowserWindowRecord): void {
    const { base, id } = rec;
    base.on('focus', () => {
      this.focusedWindowId = id;
      this.syncWindowState(id);
    });
    base.on('resize', () => {
      this.applyLayout(id);
      this.schedulePersistBounds(rec);
    });
    base.on('move', () => this.schedulePersistBounds(rec));
    base.on('maximize', () => {
      this.applyLayout(id);
      this.syncWindowState(id);
    });
    base.on('unmaximize', () => {
      this.applyLayout(id);
      this.syncWindowState(id);
    });
    base.on('enter-full-screen', () => {
      this.applyLayout(id);
      this.syncWindowState(id);
    });
    base.on('leave-full-screen', () => {
      this.applyLayout(id);
      this.syncWindowState(id);
    });
    base.on('blur', () => this.syncWindowState(id));
    base.on('closed', () => this.handleWindowClosed(id, rec));
  }

  private handleWindowClosed(id: string, rec: BrowserWindowRecord): void {
    // Closing the last normal window quits on Windows/Linux; by before-quit
    // its tabs are gone, so capture the session while they still exist.
    const lastNormal = !rec.private && ![...this.records.values()].some((r) => r !== rec && !r.private && !r.base.isDestroyed());
    if (lastNormal && !this.isQuitting) this.persistSession(id);
    if (rec.boundsTimer) clearTimeout(rec.boundsTimer);
    this.records.delete(id);
    if (this.focusedWindowId === id) this.focusedWindowId = [...this.records.keys()][0] ?? null;
    this.ctx.tabs.onWindowClosed(id);
    this.ctx.sidebar.onWindowClosed(id);
    this.ctx.miniPlayer.onWindowClosed(id);
    // BaseWindow does NOT destroy child WebContentsView webContents when it
    // closes. Close chrome/rail/sidebar explicitly or their renderer
    // processes (and private partitions, which stay alive with them) leak
    // on every closed window.
    for (const view of [rec.chromeView, rec.railView, rec.sidebarView]) {
      try {
        if (!view.webContents.isDestroyed()) view.webContents.close();
      } catch {
        /* ignore */
      }
    }
    if (rec.private) {
      try {
        void session.fromPartition(rec.partition).clearStorageData().catch(() => undefined);
      } catch {
        /* ignore */
      }
    }
    this.ctx.bus.emit('window:closed', { windowId: id });
    log.debug('window closed', id);
  }

  private schedulePersistBounds(rec: BrowserWindowRecord): void {
    if (rec.boundsTimer) clearTimeout(rec.boundsTimer);
    rec.boundsTimer = setTimeout(() => {
      rec.boundsTimer = null;
      if (rec.base.isDestroyed() || rec.base.isMaximized() || rec.base.isFullScreen()) return;
      const b = rec.base.getBounds();
      if (this.records.size <= 1 || this.focusedWindowId === rec.id) {
        this.windowStateFile.set({ x: b.x, y: b.y, width: b.width, height: b.height });
      }
    }, 400);
  }

  private syncWindowState(id: string): void {
    const st = this.state(id);
    if (st) this.broadcast(IPC.windowStateChanged, st, { windowId: id });
  }

  async close(windowId?: string): Promise<void> {
    const id = windowId ?? this.focusedWindowId;
    if (!id) return;
    const rec = this.records.get(id);
    if (!rec || rec.base.isDestroyed()) return;
    if (rec.private) {
      try {
        // chromeView always lives on `persist:feverdream`; clearing its session
        // would wipe the NORMAL profile's cookies/localStorage. Resolve the
        // window's own private partition instead.
        const ses = session.fromPartition(rec.partition);
        await ses.clearStorageData();
        await ses.clearCache();
      } catch {
        /* ignore */
      }
    }
    rec.base.close();
  }

  async minimize(windowId?: string): Promise<void> {
    const base = this.getBaseWindow(windowId ?? this.focusedWindowId ?? '');
    base?.minimize();
  }

  async toggleMaximize(windowId?: string): Promise<void> {
    const base = this.getBaseWindow(windowId ?? this.focusedWindowId ?? '');
    if (!base) return;
    if (base.isMaximized()) base.unmaximize();
    else base.maximize();
  }

  async toggleFullscreen(windowId?: string): Promise<void> {
    const base = this.getBaseWindow(windowId ?? this.focusedWindowId ?? '');
    if (!base) return;
    base.setFullScreen(!base.isFullScreen());
  }

  async focus(windowId: string): Promise<void> {
    const rec = this.records.get(windowId);
    if (!rec || rec.base.isDestroyed()) return;
    if (rec.base.isMinimized()) rec.base.restore();
    rec.base.focus();
    this.focusedWindowId = windowId;
  }

  list(): WindowState[] {
    return [...this.records.keys()].map((id) => this.state(id)).filter((s): s is WindowState => !!s);
  }

  state(windowId?: string): WindowState | null {
    const id = windowId ?? this.focusedWindowId ?? '';
    const rec = this.records.get(id);
    if (!rec || rec.base.isDestroyed()) return null;
    const b = rec.base.getBounds();
    return {
      id: rec.id,
      isPrivate: rec.private,
      isFocused: this.focusedWindowId === rec.id && rec.base.isFocused(),
      maximized: rec.base.isMaximized(),
      fullscreen: rec.base.isFullScreen(),
      bounds: { x: b.x, y: b.y, width: b.width, height: b.height },
    };
  }

  getWebContents(windowId: string) {
    const rec = this.records.get(windowId);
    if (!rec || rec.base.isDestroyed()) return null;
    try {
      return rec.chromeView.webContents.isDestroyed() ? null : rec.chromeView.webContents;
    } catch {
      return null;
    }
  }

  getActiveWindowId(): string | null {
    if (this.focusedWindowId && this.records.has(this.focusedWindowId)) return this.focusedWindowId;
    return [...this.records.keys()][0] ?? null;
  }

  getTabView(tabId: string): WebContentsView | null {
    return this.tabManager.getTabWebContentsView(tabId);
  }

  isTabDetached(tabId: string): boolean {
    return this.ctx.miniPlayer.isOpen() && this.ctx.miniPlayer.activeTabId() === tabId;
  }

  detachTabView(tabId: string): void {
    const tab = this.tabManager.rawTab(tabId);
    const rec = tab ? this.records.get(tab.windowId) : null;
    if (!tab || !rec || !tab.view || rec.base.isDestroyed()) return;
    try {
      rec.base.contentView.removeChildView(tab.view);
    } catch {
      /* ignore */
    }
    this.applyLayout(rec.id);
  }

  reattachTabView(tabId: string, windowId?: string): void {
    const tab = this.tabManager.get(tabId);
    const rec = this.records.get(windowId ?? tab?.windowId ?? '');
    if (!tab || !rec || rec.base.isDestroyed()) return;
    const view = this.tabManager.getTabWebContentsView(tabId);
    if (!view) return;
    try {
      rec.base.contentView.removeChildView(view);
      rec.base.contentView.addChildView(view);
    } catch {
      /* ignore */
    }
    this.applyLayout(rec.id);
  }

  /* ------------------------------- layout ------------------------------- */

  applyLayout(windowId: string): void {
    const rec = this.records.get(windowId);
    if (!rec || rec.base.isDestroyed()) return;
    const [width, height] = rec.base.getContentSize();
    const settings = this.ctx.settings.get();
    const sidebarAppOpen = !!rec.sidebarAppId;
    const rects = computeWindowRects(width, height, settings, {
      sidebarAppOpen,
      findBarOpen: rec.findBarOpen,
      railPanelWidth: rec.railPanelWidth,
      chromeHeight: rec.chromeHeight || undefined,
      chromeOverlay: rec.chromeOverlay,
    });
    if (rec.chromeReady && rec.sentWindowHeight !== height) {
      rec.sentWindowHeight = height;
      rec.chromeView.webContents.send(IPC.chromeWindowHeight, height);
    }

    try {
      rec.chromeView.setBounds(rects.chrome);
      rec.chromeView.setVisible(rects.chrome.height > 0 && rects.chrome.width > 0 && rec.chromeReady);
      // Re-adding an existing child moves it to the top of the z-order.
      if (rects.overlay) rec.base.contentView.addChildView(rec.chromeView);
    } catch (e) {
      log.debug('chrome setBounds failed', (e as Error).message);
    }

    try {
      if (rects.rail) {
        rec.railView.setBounds(rects.rail);
        if (!rec.railView.webContents.isDestroyed() && !rec.railView.webContents.isLoading()) rec.railView.setVisible(true);
      } else {
        rec.railView.setVisible(false);
      }
    } catch (e) {
      log.debug('rail setBounds failed', (e as Error).message);
    }

    try {
      if (rects.sidebarApp && sidebarAppOpen) {
        rec.sidebarView.setBounds(rects.sidebarApp);
        rec.sidebarView.setVisible(true);
      } else {
        rec.sidebarView.setVisible(false);
      }
    } catch {
      /* ignore */
    }

    const activeTabId = this.tabManager.getActiveTabId(windowId);
    for (const tab of this.tabManager.getWindowTabs(windowId)) {
      const view = tab.view;
      if (!view) continue;
      try {
        if (view.webContents.isDestroyed()) continue;
      } catch {
        continue;
      }
      if (this.isTabDetached(tab.id) || tab.isSleeping) {
        try {
          view.setVisible(false);
        } catch {
          /* ignore */
        }
        continue;
      }
      const isActive = tab.id === activeTabId;
      try {
        if (isActive) {
          view.setBounds(rects.content);
          view.setVisible(true);
        } else {
          view.setVisible(false);
        }
      } catch {
        /* ignore */
      }
    }
  }

  setFindBar(windowId: string, open: boolean): void {
    const rec = this.records.get(windowId);
    if (!rec) return;
    if (rec.findBarOpen === open) return;
    rec.findBarOpen = open;
    this.applyLayout(windowId);
    this.broadcast(IPC.uiCommand, { cmd: 'find-bar', open }, { windowId });
  }

  isFindBarOpen(windowId: string): boolean {
    return this.records.get(windowId)?.findBarOpen ?? false;
  }

  setRailPanel(windowId: string, width: number): void {
    const rec = this.records.get(windowId);
    if (!rec || rec.base.isDestroyed()) return;
    let max = 0;
    try {
      const [winW] = rec.base.getContentSize();
      max = Math.max(0, winW - 56 - 280);
    } catch {
      max = 0;
    }
    const next = Math.max(0, Math.min(Math.round(Number(width) || 0), max));
    if (rec.railPanelWidth === next) return;
    rec.railPanelWidth = next;
    this.applyLayout(windowId);
  }

  setChromeMetrics(windowId: string, height: number, overlay: number | 'full'): void {
    const rec = this.records.get(windowId);
    if (!rec || rec.base.isDestroyed()) return;
    const h = Number.isFinite(height) ? Math.max(0, Math.min(Math.round(height), 600)) : 0;
    const o = overlay === 'full' ? 'full' : Number.isFinite(overlay) ? Math.max(0, Math.round(overlay)) : 0;
    if (rec.chromeHeight === h && rec.chromeOverlay === o) return;
    rec.chromeHeight = h;
    rec.chromeOverlay = o;
    this.applyLayout(windowId);
  }

  openChromeDevTools(windowId?: string): void {
    const wc = this.getWebContents(windowId ?? this.focusedWindowId ?? '');
    if (wc) wc.openDevTools({ mode: 'detach' });
  }

  /* ----------------------------- broadcasting --------------------------- */

  broadcast(channel: string, payload: unknown, opts?: { windowId?: string; includeTabs?: boolean }): void {
    for (const rec of this.records.values()) {
      if (rec.base.isDestroyed()) continue;
      if (opts?.windowId && rec.id !== opts.windowId) continue;
      const targets = [rec.chromeView.webContents, rec.railView.webContents];
      for (const wc of targets) {
        try {
          if (!wc.isDestroyed()) wc.send(channel, payload);
        } catch {
          /* ignore */
        }
      }
    }
    // Internal feverdream:// pages (passwords, bookmarks, history, downloads,
    // newtab, …) subscribe to the same events as the chrome UI, so deliver
    // broadcasts to every internal tab view in scope. Web pages never receive
    // the API preload and are skipped.
    if (opts?.includeTabs !== false) {
      for (const tab of this.tabManager.allTabs()) {
        if (opts?.windowId && tab.windowId !== opts.windowId) continue;
        if (!isInternalUrl(tab.url)) continue;
        const wc = tab.webContents;
        if (!wc) continue;
        try {
          wc.send(channel, payload);
        } catch {
          /* ignore */
        }
      }
    }
  }

  refreshChrome(windowId?: string): void {
    const ids = windowId ? [windowId] : [...this.records.keys()];
    for (const id of ids) {
      const rec = this.records.get(id);
      if (!rec || rec.base.isDestroyed()) continue;
      try {
        rec.chromeView.webContents.reload();
        rec.railView.webContents.reload();
      } catch {
        /* ignore */
      }
    }
  }

  /* --------------------------- sidebar app view ------------------------- */

  async showSidebarApp(windowId: string, appId: string, url: string, _partition: string): Promise<void> {
    const rec = this.records.get(windowId);
    if (!rec || rec.base.isDestroyed()) return;
    rec.sidebarAppId = appId;
    try {
      const wc = rec.sidebarView.webContents;
      if (!wc.isDestroyed()) await wc.loadURL(url).catch(() => undefined);
    } catch (err) {
      log.warn('sidebar app load failed', (err as Error).message);
    }
    this.applyLayout(windowId);
    this.broadcast(IPC.sidebarAppsActive, appId, { windowId });
  }

  hideSidebarApp(windowId: string): void {
    const rec = this.records.get(windowId);
    if (!rec) return;
    rec.sidebarAppId = null;
    try {
      rec.sidebarView.setVisible(false);
      if (!rec.sidebarView.webContents.isDestroyed()) void rec.sidebarView.webContents.loadURL('about:blank').catch(() => undefined);
    } catch {
      /* ignore */
    }
    this.applyLayout(windowId);
    this.broadcast(IPC.sidebarAppsActive, null, { windowId });
  }

  activeSidebarApp(windowId: string): string | null {
    return this.records.get(windowId)?.sidebarAppId ?? null;
  }

  /* ------------------------- session persistence ------------------------ */

  saveSession(): void {
    try {
      // Never persist private-window state: if the focused window is private,
      // fall back to the most recently created normal window (and save nothing
      // when only private windows exist) so private URLs never hit disk.
      const focused = this.focusedWindowId ? this.records.get(this.focusedWindowId) : undefined;
      const normalWindows = [...this.records.values()].filter((r) => !r.private && !r.base.isDestroyed());
      const target = focused && !focused.private ? focused : normalWindows[normalWindows.length - 1];
      if (!target) return;
      this.persistSession(target.id);
    } catch (err) {
      log.warn('saveSession failed', (err as Error).message);
    }
  }

  private persistSession(windowId: string): void {
    try {
      const rows = this.tabManager.captureState(windowId);
      // Atomic: a crash between DELETE and INSERT would otherwise lose the
      // whole restorable session.
      this.ctx.db.tx(() => {
        this.ctx.db.run("DELETE FROM tab_sessions WHERE window_id = 'last'");
        rows.forEach((r, i) => {
          this.ctx.db.run(
            'INSERT INTO tab_sessions (window_id, position, url, title, favicon, pinned, muted, group_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            'last',
            i,
            r.url,
            r.title,
            r.favicon,
            r.pinned ? 1 : 0,
            r.muted ? 1 : 0,
            r.groupId,
          );
        });
      });
    } catch (err) {
      log.warn('saveSession failed', (err as Error).message);
    }
  }

  async restoreSession(): Promise<string | null> {
    const settings = this.ctx.settings.get();
    if (settings.startupMode !== 'restore' && settings.startupMode !== 'continue') return null;
    try {
      // Only http(s) and internal pages are ever saved; anything else is a damaged
      // row and must not be turned into a search query that leaks it off-device.
      const rows = this.ctx.db.all<{ url: string; title: string; favicon: string | null; pinned: number; muted: number; group_id: string | null }>(
        "SELECT url, title, favicon, pinned, muted, group_id FROM tab_sessions WHERE window_id = 'last' ORDER BY position ASC",
      ).filter((r) => typeof r.url === 'string' && /^(https?|feverdream):\/\/\S/i.test(r.url.trim()));
      if (rows.length === 0) return null;
      const windowId = await this.create({ url: rows[0].url });
      // Restore pinned/muted/group on the first (window-created) tab as well;
      // previously those flags were silently dropped for position 0.
      const firstTabId = this.tabManager.getActiveTabId(windowId);
      if (firstTabId) {
        const r0 = rows[0];
        try {
          if (r0.pinned) await this.tabManager.setPinned(firstTabId, true);
          if (r0.muted) await this.tabManager.setMuted(firstTabId, true);
          if (r0.group_id && this.ctx.groups.get(r0.group_id)) await this.tabManager.setGroup(firstTabId, r0.group_id);
        } catch {
          /* ignore */
        }
      }
      for (let i = 1; i < rows.length; i++) {
        const r = rows[i];
        try {
          const tab = await this.tabManager.create(windowId, { url: r.url, active: false });
          if (r.pinned) await this.tabManager.setPinned(tab.id, true);
          if (r.muted) await this.tabManager.setMuted(tab.id, true);
          if (r.group_id && this.ctx.groups.get(r.group_id)) await this.tabManager.setGroup(tab.id, r.group_id);
        } catch {
          /* skip broken entries */
        }
      }
      this.applyLayout(windowId);
      return windowId;
    } catch (err) {
      log.warn('restoreSession failed', (err as Error).message);
      return null;
    }
  }
}

