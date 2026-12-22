// TabManager: owns tab lifecycle and ordering for every window.
import { WebContentsView, shell, type WebContents } from 'electron';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { ShieldCounters, TabState } from '../shared/types';
import { normalizeNavUrl, isInternalUrl, parseInternalUrl, restorableUrl } from '../shared/url';
import { INTERNAL_TITLES, Tab } from './tab';
import type { AppContext, TabManagerContract } from './contracts';
import { IPC } from '../shared/ipc';
import { log } from './logger';
import type { WindowManager } from './windows';

export class TabManager implements TabManagerContract {
  private readonly tabs = new Map<string, Tab>();
  private readonly order = new Map<string, string[]>();
  private readonly activeTab = new Map<string, string | null>();
  private readonly closedStack: { url: string; title: string; windowId: string; isPrivate: boolean }[] = [];
  private readonly ctx: AppContext;
  private readonly windows: WindowManager;
  private sleepTimer: NodeJS.Timeout | null = null;
  private readonly wcToTabId = new Map<number, string>();
  private readonly preloadPath: string;

  constructor(ctx: AppContext, windows: WindowManager) {
    this.ctx = ctx;
    this.windows = windows;
    // dist/main/tabs.cjs and dist/main/tab.cjs (bundle) → dist/main/tab.cjs
    this.preloadPath = path.join(__dirname, 'tab.cjs');
    this.sleepTimer = setInterval(() => this.autoSleepTick(), 60_000);
    this.sleepTimer.unref?.();
  }

  /* ------------------------------ queries ------------------------------ */

  allTabs(): Tab[] {
    return [...this.tabs.values()];
  }

  getWindowTabs(windowId: string): Tab[] {
    const ids = this.order.get(windowId) ?? [];
    return ids.map((id) => this.tabs.get(id)).filter((t): t is Tab => !!t);
  }

  getActiveTabId(windowId: string): string | null {
    return this.activeTab.get(windowId) ?? null;
  }

  getWindowIdForTab(tabId: string): string | null {
    return this.tabs.get(tabId)?.windowId ?? null;
  }

  rawTab(tabId: string): Tab | null {
    return this.tabs.get(tabId) ?? null;
  }

  getTabWebContents(tabId: string): WebContents | null {
    const tab = this.tabs.get(tabId);
    if (!tab || tab.isSleeping) return null;
    return tab.webContents;
  }

  incrementTabCounter(tabId: string, category: keyof ShieldCounters): void {
    this.tabs.get(tabId)?.incrementCounter(category);
  }

  getTabWebContentsView(tabId: string): WebContentsView | null {
    const tab = this.tabs.get(tabId);
    if (!tab || tab.isSleeping) return null;
    return tab.view;
  }

  tabIdForWebContentsId(id: number): string | null {
    return this.wcToTabId.get(id) ?? null;
  }

  /* ------------------------------ create ------------------------------- */

  async create(windowId: string, opts?: { url?: string; active?: boolean; private?: boolean; index?: number }): Promise<TabState> {
    const winState = this.windows.state(windowId);
    if (!winState) throw new Error(`unknown window ${windowId}`);
    const isPrivate = opts?.private ?? winState.isPrivate;
    const partition = isPrivate ? `private:${windowId}` : 'persist:feverdream';
    const initialUrl = opts?.url && opts.url.trim() ? normalizeNavUrl(opts.url) : this.ctx.settings.get().newTabUrl || 'feverdream://newtab';

    const tab = new Tab({
      windowId,
      partition,
      isPrivate,
      url: initialUrl,
      preloadPath: this.preloadPath,
      ctx: this.ctx,
      internalUrlFor: (page, extra) => {
        const q = new URLSearchParams(extra ?? {});
        return `feverdream://${page}${q.toString() ? `?${q.toString()}` : ''}`;
      },
      openExternal: (url) => {
        void shell.openExternal(url).catch(() => undefined);
      },
      onOpenInNewTab: (url, background) => {
        void this.create(windowId, { url, active: !background }).catch((err) => log.warn('new tab from window.open failed', err));
      },
      onFindRequest: () => {
        this.windows.setFindBar(windowId, true);
        this.windows.broadcast(IPC.uiCommand, { cmd: 'find-open' }, { windowId });
      },
      onDownloadRequest: () => undefined,
    });

    this.tabs.set(tab.id, tab);
    const ids = this.order.get(windowId) ?? [];
    if (typeof opts?.index === 'number' && opts.index >= 0 && opts.index <= ids.length) ids.splice(this.zoneIndex(ids, false, opts.index), 0, tab.id);
    else ids.push(tab.id);
    this.order.set(windowId, ids);

    this.wireTab(tab);

    const base = this.windows.getBaseWindow(windowId);
    if (base && tab.view) {
      base.contentView.addChildView(tab.view);
      tab.view.setVisible(false);
    }

    const shouldActivate = opts?.active !== false;
    if (shouldActivate || !this.activeTab.get(windowId)) {
      await this.activate(tab.id, windowId);
    } else {
      this.windows.applyLayout(windowId);
    }

    this.windows.broadcast(IPC.tabCreated, tab.snapshot(), { windowId });
    // The strip appends created tabs; send the real order when inserted mid-strip.
    if (ids[ids.length - 1] !== tab.id) this.windows.broadcast(IPC.tabMoved, { tabIds: [...ids], windowId }, { windowId });
    this.ctx.bus.emit('tab:created', { tabId: tab.id, windowId });
    return tab.snapshot();
  }

  private wireTab(tab: Tab): void {
    const wc = tab.webContents;
    if (wc) {
      this.wcToTabId.set(wc.id, tab.id);
      wc.on('destroyed', () => this.wcToTabId.delete(wc.id));
    }

    let prev = tab.snapshot();
    tab.on('state', (state) => {
      // When a tab wakes from sleep it creates a new WebContents; track it.
      const currentWc = tab.webContents;
      if (currentWc) this.wcToTabId.set(currentWc.id, tab.id);
      if (state.url !== prev.url) this.windows.broadcast(IPC.tabUrlChanged, { tabId: state.id, url: state.url }, { windowId: state.windowId });
      if (state.title !== prev.title) this.windows.broadcast(IPC.tabTitleChanged, { tabId: state.id, title: state.title }, { windowId: state.windowId });
      if (state.favicon !== prev.favicon) this.windows.broadcast(IPC.tabFaviconChanged, { tabId: state.id, favicon: state.favicon }, { windowId: state.windowId });
      if (state.loading !== prev.loading) this.windows.broadcast(IPC.tabLoadingChanged, { tabId: state.id, loading: state.loading }, { windowId: state.windowId });
      if (state.isAudible !== prev.isAudible || state.isMuted !== prev.isMuted) {
        this.windows.broadcast(IPC.tabAudibleChanged, { tabId: state.id, audible: state.isAudible, muted: state.isMuted }, { windowId: state.windowId });
      }
      if (state.security !== prev.security) this.windows.broadcast(IPC.tabSecurityChanged, { tabId: state.id, security: state.security }, { windowId: state.windowId });
      if (state.blockedCount !== prev.blockedCount) {
        this.windows.broadcast(IPC.tabCountersChanged, { tabId: state.id, counters: tab.counters }, { windowId: state.windowId });
      }
      if (state.isActive !== prev.isActive) this.windows.applyLayout(state.windowId);
      prev = state;
      this.windows.broadcast(IPC.tabStateChanged, state, { windowId: state.windowId });
    });

    tab.on('closed', () => {
      try {
        if (tab.view) this.wcToTabId.delete(tab.view.webContents.id);
      } catch {
        /* ignore */
      }
    });
  }

  /* ------------------------------- close -------------------------------- */

  async close(tabId: string, _windowId?: string): Promise<void> {
    const tab = this.tabs.get(tabId);
    if (!tab) return;
    const windowId = tab.windowId;
    const snapshot = { url: tab.url, title: tab.title };
    const ids = this.order.get(windowId) ?? [];
    const index = ids.indexOf(tabId);
    const wasActive = this.activeTab.get(windowId) === tabId;

    this.tabs.delete(tabId);
    if (tab.view) {
      try {
        this.wcToTabId.delete(tab.view.webContents.id);
        this.windows.getBaseWindow(windowId)?.contentView.removeChildView(tab.view);
      } catch {
        /* ignore */
      }
    }
    this.ctx.media.removeTab(tabId);
    this.ctx.miniPlayer.onTabClosed(tabId);
    tab.destroy();
    const nextIds = ids.filter((id) => id !== tabId);
    this.order.set(windowId, nextIds);

    const reopenUrl = restorableUrl(tab.url);
    if (reopenUrl && !isInternalUrl(reopenUrl)) {
      this.closedStack.push({ ...snapshot, url: reopenUrl, windowId, isPrivate: tab.isPrivate });
      if (this.closedStack.length > 25) this.closedStack.shift();
    }

    if (wasActive) {
      const nextId = nextIds[Math.min(index, nextIds.length - 1)] ?? nextIds[nextIds.length - 1] ?? null;
      if (nextId) {
        await this.activate(nextId, windowId);
      } else {
        this.activeTab.set(windowId, null);
        await this.windows.close(windowId);
        this.ctx.bus.emit('tab:closed', { tabId, windowId, ...snapshot });
        return;
      }
    } else {
      this.windows.applyLayout(windowId);
    }

    const nextActiveTabId = this.activeTab.get(windowId) ?? null;
    this.windows.broadcast(IPC.tabClosed, { tabId, windowId, nextActiveTabId }, { windowId });
    this.ctx.bus.emit('tab:closed', { tabId, windowId, ...snapshot });
  }

  reopenClosed(): void {
    const last = this.closedStack.pop();
    if (!last) return;
    const targetWindow = this.windows.state(last.windowId) ? last.windowId : this.windows.getActiveWindowId();
    if (!targetWindow) {
      void this.windows.create({ url: last.url });
      return;
    }
    void this.create(targetWindow, { url: last.url, active: true }).catch(() => undefined);
  }

  async activate(tabId: string, _windowId?: string): Promise<void> {
    const tab = this.tabs.get(tabId);
    if (!tab) return;
    const windowId = tab.windowId;
    const previousTabId = this.activeTab.get(windowId) ?? null;
    if (previousTabId === tabId && tab.isActive) {
      this.windows.applyLayout(windowId);
      return;
    }
    if (tab.isSleeping) tab.wake();
    const newWc = tab.webContents;
    if (newWc) this.wcToTabId.set(newWc.id, tabId);

    for (const other of this.getWindowTabs(windowId)) {
      if (other.id !== tabId && other.isActive) {
        other.isActive = false;
        try {
          other.view?.setVisible(false);
        } catch {
          /* ignore */
        }
        other.emitChange();
      }
    }
    tab.isActive = true;
    tab.lastActiveAt = Date.now();
    tab.syncZoomFromPage?.();
    this.activeTab.set(windowId, tabId);

    const base = this.windows.getBaseWindow(windowId);
    if (base && tab.view && !this.windows.isTabDetached(tabId)) {
      try {
        base.contentView.removeChildView(tab.view);
        base.contentView.addChildView(tab.view);
      } catch {
        /* ignore */
      }
    }
    this.windows.applyLayout(windowId);
    tab.emitChange();
    this.windows.broadcast(IPC.tabActivated, { tabId, windowId, previousTabId }, { windowId });
    this.ctx.bus.emit('tab:activated', { tabId, windowId, previousTabId });
  }

  /* ---------------------------- navigation ----------------------------- */

  async navigate(tabId: string, url: string): Promise<void> {
    const tab = this.tabs.get(tabId);
    if (!tab) return;
    const target = normalizeNavUrl(url);
    if (tab.isSleeping) tab.wake();
    if (isInternalUrl(target)) {
      tab.url = target;
      tab.security = 'internal';
      tab.title = INTERNAL_TITLES[parseInternalUrl(target)?.page ?? ''] ?? 'FeverDream';
      tab.emitChange();
    } else if (/^https?:/i.test(target)) {
      tab.url = target;
      tab.security = target.startsWith('https://') ? 'secure' : 'insecure';
      tab.loading = true;
      tab.emitChange();
    }
    tab.loadUrl(target);
  }

  async goBack(tabId: string): Promise<void> {
    this.tabs.get(tabId)?.goBack();
  }

  async goForward(tabId: string): Promise<void> {
    this.tabs.get(tabId)?.goForward();
  }

  async reload(tabId: string, ignoreCache?: boolean): Promise<void> {
    this.tabs.get(tabId)?.reload(!!ignoreCache);
  }

  async stop(tabId: string): Promise<void> {
    this.tabs.get(tabId)?.stop();
  }

  async setMuted(tabId: string, muted: boolean): Promise<void> {
    this.tabs.get(tabId)?.setMuted(muted);
  }

  async setPinned(tabId: string, pinned: boolean): Promise<void> {
    const tab = this.tabs.get(tabId);
    if (!tab) return;
    tab.setPinned(pinned === true);
    // The strip renders pinned tabs first; main's order must match it or
    // close/neighbour activation and session restore follow a hidden order.
    const ids = this.order.get(tab.windowId) ?? [];
    const isPinned = (id: string) => !!this.tabs.get(id)?.isPinned;
    const next = [...ids.filter(isPinned), ...ids.filter((id) => !isPinned(id))];
    if (next.some((id, i) => id !== ids[i])) {
      this.order.set(tab.windowId, next);
      this.windows.broadcast(IPC.tabMoved, { tabIds: next, windowId: tab.windowId }, { windowId: tab.windowId });
    }
    this.windows.applyLayout(tab.windowId);
  }

  async setZoom(tabId: string, factor: number): Promise<void> {
    this.tabs.get(tabId)?.setZoom(factor);
  }

  async duplicate(tabId: string): Promise<TabState> {
    const tab = this.tabs.get(tabId);
    if (!tab) throw new Error('tab not found');
    const ids = this.order.get(tab.windowId) ?? [];
    const index = ids.indexOf(tabId);
    return this.create(tab.windowId, { url: tab.url, active: true, index: index >= 0 ? index + 1 : undefined });
  }

  async move(tabId: string, windowId: string, index?: number): Promise<void> {
    const tab = this.tabs.get(tabId);
    if (!tab || tab.windowId === windowId) return;
    const destWin = this.windows.state(windowId);
    if (!destWin) throw new Error('unknown window');
    if (destWin.isPrivate !== tab.isPrivate) throw new Error('cannot move tabs between private and normal windows');
    const oldWindow = tab.windowId;
    const oldIds = this.order.get(oldWindow) ?? [];
    const wasActive = this.activeTab.get(oldWindow) === tabId;
    const oldIndex = oldIds.indexOf(tabId);
    this.order.set(oldWindow, oldIds.filter((id) => id !== tabId));
    const newIds = this.order.get(windowId) ?? [];
    const insertAt = this.zoneIndex(newIds, tab.isPinned, typeof index === 'number' ? index : newIds.length);
    newIds.splice(insertAt, 0, tabId);
    this.order.set(windowId, newIds);
    const left = this.order.get(oldWindow) ?? [];
    if (left.length) this.windows.broadcast(IPC.tabMoved, { tabIds: [...left], windowId: oldWindow }, { windowId: oldWindow });

    const oldBase = this.windows.getBaseWindow(oldWindow);
    const newBase = this.windows.getBaseWindow(windowId);
    if (tab.view && !tab.isSleeping) {
      try {
        oldBase?.contentView.removeChildView(tab.view);
        newBase?.contentView.addChildView(tab.view);
      } catch {
        /* ignore */
      }
    }
    (tab as unknown as { windowId: string }).windowId = windowId;
    tab.isActive = false;

    if (wasActive) {
      const remaining = this.order.get(oldWindow) ?? [];
      const nextId = remaining[Math.min(Math.max(oldIndex, 0), remaining.length - 1)];
      if (nextId) await this.activate(nextId, oldWindow);
      else {
        this.activeTab.set(oldWindow, null);
        await this.windows.close(oldWindow);
      }
    } else {
      this.windows.applyLayout(oldWindow);
    }
    tab.emitChange();
    await this.activate(tabId, windowId);
    this.windows.broadcast(IPC.tabMoved, { tabIds: [...newIds], windowId }, { windowId });
  }

  async reorder(windowId: string, tabIds: string[]): Promise<void> {
    const current = this.order.get(windowId) ?? [];
    // Require a full permutation: a duplicate id (e.g. [a,a,b]) would
    // drop one tab from the order while duplicating another.
    if (tabIds.length !== current.length || new Set(tabIds).size !== tabIds.length) return;
    const set = new Set(current);
    if (!tabIds.every((id) => set.has(id))) return;
    const isPinned = (id: string) => !!this.tabs.get(id)?.isPinned;
    const next = [...tabIds.filter(isPinned), ...tabIds.filter((id) => !isPinned(id))];
    this.order.set(windowId, next);
    this.windows.broadcast(IPC.tabMoved, { tabIds: next, windowId }, { windowId });
    this.windows.applyLayout(windowId);
  }

  /** Clamp an insert index into the pinned zone (pinned tabs) or after it (unpinned). */
  private zoneIndex(ids: string[], pinned: boolean, index: number): number {
    const pinnedCount = ids.filter((id) => this.tabs.get(id)?.isPinned).length;
    if (Number.isNaN(index)) index = ids.length;
    return pinned ? Math.max(0, Math.min(index, pinnedCount)) : Math.max(pinnedCount, Math.min(index, ids.length));
  }

  async openDevTools(tabId: string): Promise<void> {
    this.tabs.get(tabId)?.openDevTools();
  }

  async toggleDevTools(tabId: string): Promise<void> {
    this.tabs.get(tabId)?.toggleDevTools();
  }

  async find(tabId: string, text: string, opts?: { forward?: boolean; findNext?: boolean; matchCase?: boolean }): Promise<{ requestId: number; activeMatchOrdinal: number; matches: number; finalUpdate: boolean }> {
    const tab = this.tabs.get(tabId);
    if (!tab) return { requestId: -1, activeMatchOrdinal: 0, matches: 0, finalUpdate: true };
    return tab.find(text, opts);
  }

  async findStop(tabId: string, action?: 'clearSelection' | 'keepSelection' | 'activateSelection'): Promise<void> {
    this.tabs.get(tabId)?.stopFind(action ?? 'clearSelection');
  }

  async print(tabId: string): Promise<void> {
    this.tabs.get(tabId)?.print();
  }

  async viewSource(tabId: string): Promise<void> {
    this.tabs.get(tabId)?.viewSource();
  }

  /* ------------------------------- sleep ------------------------------- */

  async sleep(tabId: string): Promise<void> {
    const tab = this.tabs.get(tabId);
    if (!tab || tab.isActive) return;
    if (tab.sleep()) {
      this.windows.applyLayout(tab.windowId);
      this.windows.broadcast(IPC.tabStateChanged, tab.snapshot(), { windowId: tab.windowId });
    }
  }

  async wake(tabId: string): Promise<void> {
    const tab = this.tabs.get(tabId);
    if (!tab || !tab.isSleeping) return;
    await this.activate(tabId);
  }

  async sleepAllInactive(windowId?: string): Promise<number> {
    const ids: string[] = windowId ? [windowId] : [...new Set(this.allTabs().map((t) => t.windowId))];
    let count = 0;
    for (const wid of ids) {
      for (const tab of this.getWindowTabs(wid)) {
        if (tab.isActive || tab.isPinned) continue;
        if (tab.sleep()) {
          count++;
          this.windows.broadcast(IPC.tabStateChanged, tab.snapshot(), { windowId: wid as string });
        }
      }
      this.windows.applyLayout(wid as string);
    }
    return count;
  }

  private autoSleepTick(): void {
    try {
      const settings = this.ctx.settings.get();
      const minutes = settings.autoSleepMinutes;
      if (!minutes || minutes <= 0) return;
      const cutoff = Date.now() - minutes * 60_000;
      for (const tab of this.tabs.values()) {
        if (tab.isActive || tab.isPinned || tab.isSleeping || tab.isAudible) continue;
        if (tab.lastActiveAt > cutoff) continue;
        if (tab.sleep()) {
          this.windows.broadcast(IPC.tabStateChanged, tab.snapshot(), { windowId: tab.windowId });
          this.windows.applyLayout(tab.windowId);
        }
      }
    } catch (err) {
      log.debug('autoSleepTick error', (err as Error).message);
    }
  }

  setSleepingAllowed(tabId: string, _allowed: boolean): void {
    void tabId;
  }

  /* ------------------------------- lists ------------------------------- */

  list(windowId?: string): TabState[] {
    if (windowId) return this.getWindowTabs(windowId).map((t) => t.snapshot());
    return this.allTabs().map((t) => t.snapshot());
  }

  get(tabId: string): TabState | null {
    const tab = this.tabs.get(tabId);
    return tab ? tab.snapshot() : null;
  }

  async closeOthers(tabId: string): Promise<void> {
    const tab = this.tabs.get(tabId);
    if (!tab) return;
    const ids = this.order.get(tab.windowId) ?? [];
    await this.closeBulk(tab.windowId, tabId, ids.filter((id) => id !== tabId), true);
  }

  async closeToRight(tabId: string): Promise<void> {
    const tab = this.tabs.get(tabId);
    if (!tab) return;
    const ids = this.order.get(tab.windowId) ?? [];
    const idx = ids.indexOf(tabId);
    if (idx < 0) return;
    await this.closeBulk(tab.windowId, tabId, ids.slice(idx + 1), false);
  }

  /** Bulk closes skip pinned tabs and move focus to the anchor first, so
   *  closing never activates (and wakes) a tab that is about to close. */
  private async closeBulk(windowId: string, anchor: string, candidates: string[], focusAnchor: boolean): Promise<void> {
    const doomed = candidates.filter((id) => !this.tabs.get(id)?.isPinned);
    const active = this.activeTab.get(windowId);
    if (focusAnchor || (active && doomed.includes(active))) await this.activate(anchor, windowId);
    for (const id of doomed) await this.close(id);
  }

  async setGroup(tabId: string, groupId: string | null): Promise<void> {
    const tab = this.tabs.get(tabId);
    if (!tab) return;
    tab.groupId = groupId;
    tab.emitChange();
    this.windows.applyLayout(tab.windowId);
  }

  captureState(windowId: string): { url: string; title: string; favicon: string | null; pinned: boolean; muted: boolean; groupId: string | null }[] {
    // Private tabs are never part of the restorable session.
    return this.getWindowTabs(windowId).filter((t) => !t.isPrivate).map((t) => ({
      url: restorableUrl(t.url),
      title: t.title,
      favicon: t.favicon,
      pinned: t.isPinned,
      muted: t.isMuted,
      groupId: t.groupId,
    }));
  }

  onWindowClosed(windowId: string): void {
    // A private window's closed tabs must not be reopenable in a normal window.
    for (let i = this.closedStack.length - 1; i >= 0; i--) {
      if (this.closedStack[i].windowId === windowId && this.closedStack[i].isPrivate) this.closedStack.splice(i, 1);
    }
    for (const tab of this.getWindowTabs(windowId)) {
      this.tabs.delete(tab.id);
      this.ctx.media.removeTab(tab.id);
      try {
        if (tab.view) this.wcToTabId.delete(tab.view.webContents.id);
      } catch {
        /* ignore */
      }
      tab.destroy();
    }
    this.order.delete(windowId);
    this.activeTab.delete(windowId);
  }

  destroy(): void {
    if (this.sleepTimer) clearInterval(this.sleepTimer);
  }
}

export { randomUUID };
