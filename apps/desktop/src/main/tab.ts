// A single browser tab: owns its WebContentsView, navigation state, sleeping
// (hibernation) state, zoom, find-in-page and shield counters, and emits
// granular events through the shared EventBus.
import { WebContentsView, type WebContents, type Session } from 'electron';
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import type { ShieldCounters, TabState } from '../shared/types';
import { hostnameOf, internalPageOf, isInternalUrl, logicalInternalUrl } from '../shared/url';
import { isBlockedNav, isExternalProtocol, securityForUrl } from './url-policy';
import type { AppContext } from './contracts';
import { IPC } from '../shared/ipc';
import { ensureProtocolForSession } from './protocol';
import { stepZoom, ZOOM_MAX, ZOOM_MIN } from '../shared/zoom';

export interface TabInit {
  id?: string;
  windowId: string;
  partition: string;
  isPrivate: boolean;
  url?: string;
  preloadPath: string;
  ctx: AppContext;
  internalUrlFor: (page: string, extra?: Record<string, string>) => string;
  openExternal: (url: string) => void;
  onOpenInNewTab?: (url: string, background: boolean) => void;
  onFindRequest?: () => void;
  onDownloadRequest?: (url: string, filename?: string) => void;
}

interface TabEvents {
  state: [TabState];
  closed: [string];
}

export class Tab extends EventEmitter<TabEvents> {
  readonly id: string;
  readonly windowId: string;
  readonly isPrivate: boolean;
  readonly partition: string;
  readonly createdAt: number;
  view: WebContentsView | null;

  url: string;
  title: string;
  favicon: string | null = null;
  loading = false;
  canGoBack = false;
  canGoForward = false;
  isActive = false;
  isPinned = false;
  isMuted = false;
  isAudible = false;
  isSleeping = false;
  isDestroyed = false;
  groupId: string | null = null;
  zoomFactor = 1;
  security: TabState['security'] = 'unknown';
  counters: ShieldCounters = { ads: 0, trackers: 0, scripts: 0, fingerprints: 0, httpsUpgrades: 0, total: 0 };
  lastActiveAt: number;

  private readonly ctx: AppContext;
  private readonly preloadPath: string;
  private readonly openExternalFn: (url: string) => void;
  private readonly internalUrlFor: (page: string, extra?: Record<string, string>) => string;
  private readonly onOpenInNewTab?: (url: string, background: boolean) => void;
  private readonly onFindRequest?: () => void;
  private readonly onDownloadRequest?: (url: string, filename?: string) => void;
  private findRequestId = 0;
  private findResultResolvers = new Map<number, (r: { requestId: number; activeMatchOrdinal: number; matches: number; finalUpdate: boolean }) => void>();
  private faviconInFlight = false;
  private sleepSnapshot: { url: string; title: string; favicon: string | null } | null = null;
  private lastEmittedUrl = '';
  private lastEmittedTitle = '';
  private lastEmittedLoading = false;
  private lastEmittedAudible = false;
  private lastEmittedMuted = false;
  private lastEmittedSecurity: TabState['security'] = 'unknown';
  private lastEmittedFavicon: string | null = null;

  constructor(init: TabInit) {
    super();
    this.id = init.id ?? randomUUID();
    this.windowId = init.windowId;
    this.isPrivate = init.isPrivate;
    this.partition = init.partition;
    this.ctx = init.ctx;
    this.preloadPath = init.preloadPath;
    this.openExternalFn = init.openExternal;
    this.internalUrlFor = init.internalUrlFor;
    this.onOpenInNewTab = init.onOpenInNewTab;
    this.onFindRequest = init.onFindRequest;
    this.onDownloadRequest = init.onDownloadRequest;
    this.createdAt = Date.now();
    this.lastActiveAt = this.createdAt;
    this.url = init.url ?? 'feverdream://newtab';
    this.title = this.titleForUrl(this.url);
    this.security = securityForUrl(this.url);
    this.view = null;
    this.createView(this.url);
  }

  private titleForUrl(url: string): string {
    if (isInternalUrl(url)) {
      // Shell documents (index.internal.html?url=…) carry the logical page
      // in the query param; unwrap it like onUrlCommitted does.
      const p = logicalInternalUrl(url) ?? internalPageOf(url);
      if (p) return INTERNAL_TITLES[p.page] ?? 'FeverDream';
    }
    if (url === 'about:blank') return 'New Tab';
    return url || 'New Tab';
  }

  private createView(initialUrl: string): void {
    const view = new WebContentsView({
      webPreferences: {
        preload: this.preloadPath,
        partition: this.partition,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        allowRunningInsecureContent: false,
        webviewTag: false,
        spellcheck: this.ctx.settings.get().spellcheck,
        backgroundThrottling: this.ctx.settings.get().backgroundThrottling,
        // Keep tabs alive in background so audio (Media Hub) keeps playing and
        // timers behave like a normal browser.
        safeDialogs: true,
      },
    });
    // Tabs in private windows live in their own `private:<windowId>` partition;
    // it must carry the feverdream:// handler for internal pages (newtab, etc.).
    try {
      ensureProtocolForSession(view.webContents.session);
    } catch {
      /* ignore */
    }
    this.view = view;
    view.setBackgroundColor('#ffffff');
    this.wireWebContents(view.webContents, initialUrl);
    this.loadUrl(initialUrl);
  }

  get webContents(): WebContents | null {
    if (!this.view || this.isDestroyed) return null;
    try {
      if (this.view.webContents.isDestroyed()) return null;
      return this.view.webContents;
    } catch {
      return null;
    }
  }

  private wireWebContents(wc: WebContents, initialUrl: string): void {
    wc.setWindowOpenHandler((details) => {
      const url = details.url;
      if (!url) return { action: 'deny' };
      if (isExternalProtocol(url)) {
        this.openExternalFn(url);
        return { action: 'deny' };
      }
      if (isInternalUrl(url)) {
        // Open internal pages in a real tab rather than an uncontrolled window.
        this.onOpenInNewTab?.(url, details.disposition === 'background-tab');
        return { action: 'deny' };
      }
      if (details.disposition === 'new-window' || details.disposition === 'foreground-tab' || details.disposition === 'background-tab') {
        if (details.features && /width=|height=/.test(details.features)) {
          // Popup-style window (OAuth/SSO): still open as a tab; OAuth in this
          // app uses the system browser loopback flow.
        }
        this.onOpenInNewTab?.(url, details.disposition === 'background-tab');
        return { action: 'deny' };
      }
      return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true } };
    });

    wc.on('will-navigate', (event, url) => {
      if (isBlockedNav(url)) {
        event.preventDefault();
        if (isExternalProtocol(url)) this.openExternalFn(url);
      }
    });

    wc.on('will-redirect', (event, url) => {
      if (isBlockedNav(url)) {
        event.preventDefault();
        if (isExternalProtocol(url)) this.openExternalFn(url);
      }
    });

    wc.on('found-in-page', (_e, result) => {
      this.handleFoundInPage(result);
      this.ctx.windows.broadcast(IPC.tabFoundInPage, { tabId: this.id, result }, { windowId: this.windowId });
    });

    wc.on('did-start-loading', () => {
      this.loading = true;
      this.emitChange();
    });

    // Keep shield counter state alive and notify the UI when the page commits.
    wc.on('did-start-navigation', (event) => {
      if (!event.isMainFrame || event.isSameDocument) return;
      this.updateCanGo();
    });

    wc.on('did-stop-loading', () => {
      this.loading = false;
      this.revertToCommittedUrl();
      this.emitChange();
    });

    wc.on('did-navigate', (_e, url) => {
      this.onUrlCommitted(url);
    });

    wc.on('did-navigate-in-page', (_e, url, isMainFrame) => {
      if (!isMainFrame) return;
      this.onUrlCommitted(url);
    });

    wc.on('did-finish-load', () => {
      this.updateCanGo();
      this.emitChange();
    });

    wc.on('page-title-updated', (_e, title) => {
      // Internal pages keep their canonical page title (the shell document's
      // generic <title> would otherwise overwrite it); web pages adopt theirs
      // and patch the history row recorded at commit time.
      if (isInternalUrl(this.url)) this.title = this.titleForUrl(this.url);
      else {
        this.title = title || this.titleForUrl(this.url);
        if (!this.isPrivate && title) this.ctx.history.updateTitle?.(this.url, title);
      }
      this.emitChange();
    });

    wc.on('page-favicon-updated', (_e, favicons) => {
      if (this.isPrivate || !favicons || favicons.length === 0) return;
      this.favicon = favicons[favicons.length - 1] ?? null;
      this.emitChange();
    });

    wc.on('did-navigate', (_e, url) => {
      if (!this.pendingFailedEntry || !url.includes('feverdream%3A%2F%2Ferror')) return;
      const failed = this.pendingFailedEntry;
      this.pendingFailedEntry = null;
      this.dropFailedEntry(failed);
    });

    wc.on('did-fail-load', (_e, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (!isMainFrame || errorCode === -3 /* ERR_ABORTED */) return;
      if (validatedURL && validatedURL.startsWith('feverdream://')) return;
      const errUrl = `feverdream://error?url=${encodeURIComponent(validatedURL || this.url)}&code=${errorCode}&desc=${encodeURIComponent(errorDescription)}`;
      this.url = errUrl;
      this.security = 'internal';
      this.title = 'Page unavailable';
      this.loading = false;
      const failed = validatedURL || '';
      this.pendingFailedEntry = failed;
      void this.loadInternalUrl(errUrl);
      this.emitChange();
    });

    wc.on('audio-state-changed', (event) => {
      const audible = !!event.audible;
      if (audible !== this.isAudible) {
        this.isAudible = audible;
        this.emitChange();
      }
    });

    wc.on('render-process-gone', (_e, details) => {
      if (details.reason === 'clean-exit' || this.isDestroyed) return;
      this.loading = false;
      this.title = 'Tab crashed';
      this.emitChange();
    });

    wc.on('before-input-event', (event, input) => {
      // Shortcuts handled in-page: Esc closes find bar, Ctrl/Cmd+F opens it.
      if (input.type !== 'keyDown') return;
      const mod = process.platform === 'darwin' ? input.meta : input.control;
      if (mod && !input.shift && !input.alt && input.key.toLowerCase() === 'f') {
        event.preventDefault();
        this.onFindRequest?.();
      } else if (input.key === 'F3' || (mod && input.key.toLowerCase() === 'g')) {
        event.preventDefault();
        this.ctx.windows.broadcast(IPC.uiCommand, { cmd: 'find-next', tabId: this.id, forward: input.key === 'F3' ? !input.shift : !input.shift }, { windowId: this.windowId });
      } else if (mod && !input.shift && !input.alt && input.key.toLowerCase() === 'l') {
        // Focus the address bar from page content (Cmd/Ctrl+L).
        event.preventDefault();
        this.ctx.windows.broadcast(IPC.uiCommand, { cmd: 'focus-address' }, { windowId: this.windowId });
      } else if (input.control && !input.meta && !input.alt && input.key === 'Tab') {
        // Ctrl+Tab / Ctrl+Shift+Tab cycles tabs from page content too.
        event.preventDefault();
        this.ctx.windows.broadcast(IPC.uiCommand, { cmd: 'cycle-tab', delta: input.shift ? -1 : 1 }, { windowId: this.windowId });
      } else if (mod && !input.alt && (input.key === '=' || input.key === '+' || input.key === '-' || input.key === '_' || input.key === '0')) {
        // Zoom in / out / reset (advertised on the shortcuts page).
        const dir = input.key === '=' || input.key === '+' ? 1 : input.key === '-' || input.key === '_' ? -1 : 0;
        this.syncZoomFromPage();
        const next = stepZoom(this.zoomFactor, dir);
        event.preventDefault();
        this.setZoom(next);
      }
    });

    // Block downloads that target internal pages; normal downloads are handled by session.
    void initialUrl;
  }

  private pendingFailedEntry: string | null = null;

  /** The failed load leaves its own entry under the error page; Back would re-fail into it forever. */
  private dropFailedEntry(failedUrl: string): void {
    try {
      const h = this.webContents?.navigationHistory;
      if (!h || !failedUrl) return;
      const active = h.getActiveIndex();
      const i = active - 1;
      const errorDoc = h.getEntryAtIndex(active)?.url ?? '';
      if (i < 0 || !errorDoc.includes('feverdream%3A%2F%2Ferror') || h.getEntryAtIndex(i)?.url !== failedUrl || !h.removeEntryAtIndex(i)) return;
      // A failed "Try again" leaves the previous copy of this same error page underneath.
      while (h.getActiveIndex() > 0 && h.getEntryAtIndex(h.getActiveIndex() - 1)?.url === errorDoc && h.removeEntryAtIndex(h.getActiveIndex() - 1)) {
        /* drop stacked duplicates */
      }
      this.emitChange();
    } catch {
      /* history API unavailable */
    }
  }

  private async loadInternalUrl(url: string): Promise<void> {
    const wc = this.webContents;
    if (!wc) return;
    const local = this.ctx.windows.getInternalDocumentUrl?.(url);
    if (local) {
      try {
        await wc.loadURL(local);
        return;
      } catch {
        /* fall through to protocol handler */
      }
    }
    try {
      await wc.loadURL(url);
    } catch {
      /* load failures are surfaced via did-fail-load */
    }
  }

  /** navigate() shows the target URL optimistically; a load that is stopped or
   *  aborted before committing must not leave that URL over the page still shown. */
  private revertToCommittedUrl(): void {
    const committed = this.webContents?.getURL?.() ?? '';
    if (!committed || this.url.startsWith('feverdream://error')) return;
    const logical = logicalInternalUrl(committed);
    const url = logical ? logical.url : committed;
    if (url === this.url || url.startsWith('feverdream://error')) return;
    this.url = url;
    this.security = securityForUrl(url);
    this.updateCanGo();
  }

  private onUrlCommitted(committedUrl: string): void {
    // Internal pages load through a shell document; keep the logical
    // feverdream://<page> URL on the tab so the omnibox, history filter and
    // broadcasts see a stable address.
    const logical = logicalInternalUrl(committedUrl);
    const url = logical ? logical.url : committedUrl;
    this.url = url;
    this.security = securityForUrl(url);
    this.updateCanGo();
    if (logical) {
      this.title = INTERNAL_TITLES[logical.page] ?? 'FeverDream';
      this.favicon = null;
    } else if (!this.title || this.title === 'about:blank') {
      this.title = url;
    }
    this.lastActiveAt = Date.now();
    this.syncZoomFromPage();
    this.emitChange();
    if (!isInternalUrl(url) && !this.isPrivate) {
      this.recordHistory(url);
      this.maybeStoreFavicon();
    }
  }

  private maybeStoreFavicon(): void {
    if (this.faviconInFlight || !this.favicon || !this.favicon.startsWith('http')) return;
    const host = hostnameOf(this.url);
    if (!host || this.favicon.length > 2048) return;
    this.faviconInFlight = true;
    // Store last-known favicon URL per domain (cheap, no network fetch here).
    try {
      this.ctx.db.run(
        'INSERT INTO favicons (domain, data_url, updated_at) VALUES (?, ?, ?) ON CONFLICT(domain) DO UPDATE SET data_url = excluded.data_url, updated_at = excluded.updated_at',
        host,
        this.favicon,
        Date.now(),
      );
    } catch {
      /* ignore */
    }
    this.faviconInFlight = false;
  }

  private recordHistory(url: string): void {
    try {
      if (!/^https?:/i.test(url)) return;
      this.ctx.history.add({ url, title: this.title || hostnameOf(url), favicon: this.favicon });
    } catch {
      /* never break navigation on history errors */
    }
  }

  private updateCanGo(): void {
    const wc = this.webContents;
    if (!wc) {
      this.canGoBack = false;
      this.canGoForward = false;
      return;
    }
    try {
      this.canGoBack = wc.navigationHistory.canGoBack();
      this.canGoForward = wc.navigationHistory.canGoForward();
    } catch {
      this.canGoBack = false;
      this.canGoForward = false;
    }
  }

  loadUrl(url: string, opts?: { replace?: boolean }): void {
    if (this.isDestroyed) return;
    const wc = this.webContents;
    if (!wc) return;
    if (isBlockedNav(url)) {
      if (isExternalProtocol(url)) this.openExternalFn(url);
      return;
    }
    try {
      // Any feverdream:// page (including unknown ones that render the
      // UnknownPage screen) must load through the shell document so relative
      // assets resolve; isInternalUrl() only accepts known pages.
      if (isInternalUrl(url) || /^feverdream:\/\//i.test(url)) {
        const local = this.ctx.windows.getInternalDocumentUrl?.(url);
        if (local) {
          void wc.loadURL(local).catch(() => undefined);
          return;
        }
      }
      void wc.loadURL(url).catch(() => undefined);
      void opts;
    } catch (err) {
      console.error('[tab] loadUrl failed', err);
    }
  }

  emitUrl(url: string, loading = false): void {
    this.lastEmittedUrl = url;
    this.lastEmittedLoading = loading;
    this.emit('state', this.snapshot());
  }

  /* ------------------------------- state -------------------------------- */

  snapshot(): TabState {
    return {
      id: this.id,
      url: this.url,
      title: this.title,
      favicon: this.favicon,
      loading: this.loading,
      canGoBack: this.canGoBack,
      canGoForward: this.canGoForward,
      isActive: this.isActive,
      isPinned: this.isPinned,
      isMuted: this.isMuted,
      isAudible: this.isAudible,
      isSleeping: this.isSleeping,
      isPrivate: this.isPrivate,
      windowId: this.windowId,
      groupId: this.groupId,
      zoomFactor: this.zoomFactor,
      blockedCount: this.counters.total,
      security: this.security,
      createdAt: this.createdAt,
    };
  }

  emitChange(): void {
    if (this.isDestroyed) return;
    this.emit('state', this.snapshot());
  }

  /* --------------------------- navigation ops --------------------------- */

  goBack(): void {
    const wc = this.webContents;
    if (!wc) return;
    const nav = wc.navigationHistory;
    if (nav.canGoBack()) nav.goBack();
  }

  goForward(): void {
    const wc = this.webContents;
    if (!wc) return;
    const nav = wc.navigationHistory;
    if (nav.canGoForward()) nav.goForward();
  }

  reload(ignoreCache = false): void {
    const wc = this.webContents;
    if (!wc) return;
    if (isInternalUrl(this.url)) {
      // Re-run the internal page with a fresh document.
      if (ignoreCache) wc.reloadIgnoringCache();
      else wc.reload();
      return;
    }
    if (ignoreCache) wc.reloadIgnoringCache();
    else wc.reload();
  }

  stop(): void {
    this.webContents?.stop();
  }

  /** Chromium zoom is per-origin: a cross-origin navigation, or another tab
   *  zooming the same origin, changes the page zoom under us. */
  syncZoomFromPage(): void {
    const wc = this.webContents;
    if (!wc) return;
    try {
      const z = wc.getZoomFactor();
      if (Number.isFinite(z) && z > 0) this.zoomFactor = z;
    } catch {
      /* destroyed */
    }
  }

  setZoom(factor: number): void {
    // Non-finite input (NaN/Infinity from a malformed caller) keeps the
    // current zoom instead of poisoning zoomFactor with NaN.
    if (!Number.isFinite(factor)) return;
    const clamped = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, factor));
    this.zoomFactor = clamped;
    const wc = this.webContents;
    if (wc) {
      try {
        wc.setZoomFactor(clamped);
      } catch {
        /* ignore */
      }
    }
    this.emitChange();
  }

  setMuted(muted: boolean): void {
    this.isMuted = muted;
    const wc = this.webContents;
    if (wc) {
      try {
        wc.setAudioMuted(muted);
      } catch {
        /* ignore */
      }
    }
    this.emitChange();
  }

  setPinned(pinned: boolean): void {
    this.isPinned = pinned;
    this.emitChange();
  }

  /* --------------------------- find in page ----------------------------- */

  find(text: string, opts?: { forward?: boolean; findNext?: boolean; matchCase?: boolean }): Promise<{ requestId: number; activeMatchOrdinal: number; matches: number; finalUpdate: boolean }> {
    const wc = this.webContents;
    if (!wc) return Promise.resolve({ requestId: -1, activeMatchOrdinal: 0, matches: 0, finalUpdate: true });
    if (!text) {
      this.cancelPendingFinds();
      wc.stopFindInPage('clearSelection');
      return Promise.resolve({ requestId: -1, activeMatchOrdinal: 0, matches: 0, finalUpdate: true });
    }
    // A new query supersedes any in-flight one: Chromium silently drops the
    // older request's finalUpdate, so resolve it now instead of waiting on
    // the timeout.
    this.cancelPendingFinds();
    return new Promise((resolve) => {
      const timeout = setTimeout(() => {
        this.findResultResolvers.delete(pending);
        resolve({ requestId: pending, activeMatchOrdinal: 0, matches: 0, finalUpdate: true });
      }, 1500);
      // Chromium assigns the request id and reports it in the 'found-in-page'
      // result; register the resolver under the id returned by findInPage.
      const pending = wc.findInPage(text, {
        forward: opts?.forward ?? true,
        findNext: opts?.findNext ?? false,
        matchCase: opts?.matchCase ?? false,
      });
      this.findResultResolvers.set(pending, (r) => {
        clearTimeout(timeout);
        resolve(r);
      });
    });
  }

  /** Called from main when webContents emits 'found-in-page'. */
  handleFoundInPage(result: { requestId: number; activeMatchOrdinal: number; matches: number; finalUpdate: boolean }): void {
    if (!result.finalUpdate) return;
    const resolver = this.findResultResolvers.get(result.requestId);
    if (resolver) {
      this.findResultResolvers.delete(result.requestId);
      resolver(result);
    }
  }

  stopFind(action: 'clearSelection' | 'keepSelection' | 'activateSelection' = 'clearSelection'): void {
    this.cancelPendingFinds();
    this.webContents?.stopFindInPage(action);
  }

  /** Resolve every unresolved find with a cancelled result so callers never hang. */
  private cancelPendingFinds(): void {
    if (this.findResultResolvers.size === 0) return;
    const pending = [...this.findResultResolvers.values()];
    this.findResultResolvers.clear();
    for (const resolve of pending) {
      resolve({ requestId: -1, activeMatchOrdinal: 0, matches: 0, finalUpdate: true });
    }
  }

  /* ------------------------------ sleep --------------------------------- */

  /** Hibernate the tab: keep its metadata, discard the renderer process.
   *  Returns true if the tab was hibernated. */
  sleep(): boolean {
    if (this.isSleeping || this.isDestroyed || this.isActive) return false;
    if (this.isAudible) return false;
    if (isInternalUrl(this.url)) return false;
    const wc = this.webContents;
    if (wc) {
      this.sleepSnapshot = { url: this.url, title: this.title, favicon: this.favicon };
      this.view?.setVisible(false);
      // Detach the old view before discarding it so repeated sleep/wake cycles
      // do not accumulate orphaned child views in the window's contentView.
      try {
        if (this.view) this.ctx.windows.getBaseWindow(this.windowId)?.contentView.removeChildView(this.view);
      } catch {
        /* ignore */
      }
      try {
        wc.removeAllListeners();
        (wc as unknown as { close: () => void }).close();
      } catch {
        /* ignore */
      }
      this.view = null;
    }
    this.sleepSnapshot = this.sleepSnapshot ?? { url: this.url, title: this.title, favicon: this.favicon };
    this.isSleeping = true;
    this.loading = false;
    this.canGoBack = false;
    this.canGoForward = false;
    this.emitChange();
    return true;
  }

  /** Wake a hibernated tab by creating a fresh WebContentsView at its last URL. */
  wake(): void {
    if (!this.isSleeping || this.isDestroyed) return;
    const target = this.sleepSnapshot?.url ?? this.url;
    this.isSleeping = false;
    this.url = target;
    this.title = this.sleepSnapshot?.title ?? this.titleForUrl(target);
    this.favicon = this.sleepSnapshot?.favicon ?? this.favicon;
    this.security = securityForUrl(target);
    this.sleepSnapshot = null;
    this.createView(target);
    this.emitChange();
  }

  /* ------------------------- misc operations --------------------------- */

  viewSource(): void {
    const wc = this.webContents;
    if (!wc || isInternalUrl(this.url)) return;
    try {
      void wc.loadURL(`view-source:${this.url}`);
    } catch {
      /* ignore */
    }
  }

  openDevTools(): void {
    const wc = this.webContents;
    if (!wc) return;
    try {
      wc.openDevTools({ mode: 'detach' });
    } catch {
      /* ignore */
    }
  }

  toggleDevTools(): void {
    const wc = this.webContents;
    if (!wc) return;
    try {
      if (wc.isDevToolsOpened()) wc.closeDevTools();
      else wc.openDevTools({ mode: 'detach' });
    } catch {
      /* ignore */
    }
  }

  print(): void {
    const wc = this.webContents;
    if (!wc) return;
    wc.print({ silent: false, printBackground: true });
  }

  incrementCounter(category: keyof ShieldCounters): void {
    if (category === 'total') return;
    this.counters[category] += 1;
    this.counters.total += 1;
    this.emitChange();
  }

  destroy(): void {
    if (this.isDestroyed) return;
    // Capture the WebContents BEFORE flipping isDestroyed: the `webContents`
    // getter returns null once isDestroyed is true, which previously skipped
    // close() entirely and leaked the renderer process on every closed tab.
    const wc = this.webContents;
    this.isDestroyed = true;
    if (wc) {
      try {
        wc.removeAllListeners();
        (wc as unknown as { close: () => void }).close();
      } catch {
        /* ignore */
      }
    }
    this.view = null;
    this.emit('closed', this.id);
  }
}

export const INTERNAL_TITLES: Record<string, string> = {
  newtab: 'New Tab',
  settings: 'Settings',
  history: 'History',
  bookmarks: 'Bookmarks',
  downloads: 'Downloads',
  passwords: 'Passwords',
  mods: 'Mods',
  performance: 'Performance',
  about: 'About FeverDream',
  privacy: 'Privacy & data',
  shortcuts: 'Keyboard shortcuts',
  import: 'Import',
  licenses: 'Open-source licenses',
  error: 'Page unavailable',
};

export type { Session };
