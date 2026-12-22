// Preload for the chrome renderer (tab strip, toolbar, rail, panels) and for
// internal feverdream:// pages. Exposes a narrow, typed `window.feverdream`
// API via contextBridge. No Node primitives cross the bridge.
import { contextBridge, ipcRenderer } from 'electron';
import { IPC } from '../shared/ipc';

// Pre-compute the OS once so the renderer can use it synchronously without UA
// sniffing. The value is locked at preload time and never changes for the
// lifetime of the process, so it's safe to cache here.
const PLATFORM: 'darwin' | 'win32' | 'linux' | 'unknown' =
  process.platform === 'darwin' || process.platform === 'win32' || process.platform === 'linux'
    ? process.platform
    : 'unknown';
import type {
  AddressSuggestion,
  BrowsingDataTarget,
  DetectedBrowser,
  FoundInPageResult,
  MediaCommandPayload,
  ModImportResult,
  PermissionRequestPayload,
  Unsubscribe,
} from '../shared/ipc';
import type {
  AppNotification,
  InstalledExtension,
  ExtensionInstallResult,
  Bookmark,
  ClearBrowsingDataOptions,
  DownloadItem,
  UpdateStatus,
  FilterList,
  GoogleAccountInfo,
  HistoryEntry,
  ImportSummary,
  InstalledMod,
  MediaInfo,
  ModManifest,
  NewTabShortcut,
  PasswordGeneratorOptions,
  PermissionRecord,
  Settings,
  ShieldCounters,
  ShieldLevel,
  ShieldSiteReport,
  ShieldSiteSettings,
  SidebarApp,
  SyncStatus,
  TabGroup,
  TabState,
  VaultEntry,
  VaultEntrySummary,
  VaultStatus,
  WindowState,
} from '../shared/types';

function invoke<T>(channel: string, ...args: unknown[]): Promise<T> {
  return ipcRenderer.invoke(channel, ...args) as Promise<T>;
}

function on<T extends unknown[]>(channel: string, cb: (...args: T) => void): Unsubscribe {
  const listener = (_event: Electron.IpcRendererEvent, ...args: unknown[]) => cb(...(args as T));
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

const api = {
  /** Host OS as reported by Electron's `process.platform`. Stable for the
   *  lifetime of the process; populated at preload time so the renderer never
   *  has to fall back to UA sniffing. */
  platform: PLATFORM,
  isMac: PLATFORM === 'darwin',
  isWin: PLATFORM === 'win32',
  isLinux: PLATFORM === 'linux',
  app: {
    info: () => invoke(IPC.appInfo),
    openExternal: (url: string) => invoke<void>(IPC.appOpenExternal, url),
    openPath: (path: string) => invoke<string>(IPC.appOpenPath, path),
    showItemInFolder: (path: string) => invoke<void>(IPC.appShowItemInFolder, path),
    quit: () => invoke<void>(IPC.appQuit),
    relaunch: () => invoke<void>(IPC.appRelaunch),
    reload: () => invoke<void>(IPC.appReload),
    checkUpdate: () => invoke<void>(IPC.appCheckUpdate),
    installUpdate: () => invoke<void>(IPC.appInstallUpdate),
    onUpdateStatus: (cb: (s: UpdateStatus) => void) => on<[UpdateStatus]>(IPC.appUpdateStatus, cb),
    onNotification: (cb: (n: AppNotification) => void) => on<[AppNotification]>(IPC.appNotification, cb),
    dismissNotification: (id: string) => invoke<void>(IPC.appNotificationDismiss, id),
  },
  window: {
    create: (opts?: { private?: boolean; url?: string }) => invoke<string>(IPC.windowCreate, opts),
    close: (windowId?: string) => invoke<void>(IPC.windowClose, windowId),
    minimize: (windowId?: string) => invoke<void>(IPC.windowMinimize, windowId),
    toggleMaximize: (windowId?: string) => invoke<void>(IPC.windowToggleMaximize, windowId),
    toggleFullscreen: (windowId?: string) => invoke<void>(IPC.windowToggleFullscreen, windowId),
    focus: (windowId: string) => invoke<void>(IPC.windowFocus, windowId),
    list: () => invoke<WindowState[]>(IPC.windowList),
    state: (windowId?: string) => invoke<WindowState | null>(IPC.windowState, windowId),
    onStateChanged: (cb: (s: WindowState) => void) => on<[WindowState]>(IPC.windowStateChanged, cb),
  },
  tabs: {
    create: (opts?: { url?: string; windowId?: string; active?: boolean; private?: boolean; index?: number }) => invoke<TabState>(IPC.tabCreate, opts),
    close: (tabId: string, windowId?: string) => invoke<void>(IPC.tabClose, tabId, windowId),
    activate: (tabId: string, windowId?: string) => invoke<void>(IPC.tabActivate, tabId, windowId),
    navigate: (tabId: string, url: string) => invoke<void>(IPC.tabNavigate, tabId, url),
    goBack: (tabId: string) => invoke<void>(IPC.tabGoBack, tabId),
    goForward: (tabId: string) => invoke<void>(IPC.tabGoForward, tabId),
    reload: (tabId: string, ignoreCache?: boolean) => invoke<void>(IPC.tabReload, tabId, ignoreCache),
    stop: (tabId: string) => invoke<void>(IPC.tabStop, tabId),
    setMuted: (tabId: string, muted: boolean) => invoke<void>(IPC.tabSetMuted, tabId, muted),
    setPinned: (tabId: string, pinned: boolean) => invoke<void>(IPC.tabSetPinned, tabId, pinned),
    setZoom: (tabId: string, factor: number) => invoke<void>(IPC.tabSetZoom, tabId, factor),
    duplicate: (tabId: string) => invoke<TabState>(IPC.tabDuplicate, tabId),
    move: (tabId: string, windowId: string, index?: number) => invoke<void>(IPC.tabMove, tabId, windowId, index),
    reorder: (windowId: string, tabIds: string[]) => invoke<void>(IPC.tabReorder, windowId, tabIds),
    openDevTools: (tabId: string) => invoke<void>(IPC.tabOpenDevTools, tabId),
    toggleDevTools: (tabId: string) => invoke<void>(IPC.tabToggleDevTools, tabId),
    find: (tabId: string, text: string, opts?: { forward?: boolean; findNext?: boolean; matchCase?: boolean }) => invoke<FoundInPageResult>(IPC.tabFind, tabId, text, opts),
    findStop: (tabId: string, action?: 'clearSelection' | 'keepSelection' | 'activateSelection') => invoke<void>(IPC.tabFindStop, tabId, action),
    print: (tabId: string) => invoke<void>(IPC.tabPrint, tabId),
    viewSource: (tabId: string) => invoke<void>(IPC.tabViewSource, tabId),
    sleep: (tabId: string) => invoke<void>(IPC.tabSleep, tabId),
    wake: (tabId: string) => invoke<void>(IPC.tabWake, tabId),
    sleepAllInactive: (windowId?: string) => invoke<number>(IPC.tabSleepAllInactive, windowId),
    list: (windowId?: string) => invoke<TabState[]>(IPC.tabList, windowId),
    get: (tabId: string) => invoke<TabState | null>(IPC.tabGet, tabId),
    closeOthers: (tabId: string) => invoke<void>(IPC.tabCloseOthers, tabId),
    closeToRight: (tabId: string) => invoke<void>(IPC.tabCloseToRight, tabId),
    reopenClosed: () => invoke<void>(IPC.tabReopenClosed),
    onStateChanged: (cb: (t: TabState) => void) => on<[TabState]>(IPC.tabStateChanged, cb),
    onCreated: (cb: (t: TabState) => void) => on<[TabState]>(IPC.tabCreated, cb),
    onClosed: (cb: (ev: { tabId: string; windowId: string; nextActiveTabId: string | null }) => void) => on<[{ tabId: string; windowId: string; nextActiveTabId: string | null }]>(IPC.tabClosed, cb),
    onActivated: (cb: (ev: { tabId: string; windowId: string; previousTabId: string | null }) => void) => on<[{ tabId: string; windowId: string; previousTabId: string | null }]>(IPC.tabActivated, cb),
    onMoved: (cb: (ev: { tabIds: string[]; windowId: string }) => void) => on<[{ tabIds: string[]; windowId: string }]>(IPC.tabMoved, cb),
    onTitleChanged: (cb: (ev: { tabId: string; title: string }) => void) => on<[{ tabId: string; title: string }]>(IPC.tabTitleChanged, cb),
    onFaviconChanged: (cb: (ev: { tabId: string; favicon: string | null }) => void) => on<[{ tabId: string; favicon: string | null }]>(IPC.tabFaviconChanged, cb),
    onUrlChanged: (cb: (ev: { tabId: string; url: string }) => void) => on<[{ tabId: string; url: string }]>(IPC.tabUrlChanged, cb),
    onLoadingChanged: (cb: (ev: { tabId: string; loading: boolean }) => void) => on<[{ tabId: string; loading: boolean }]>(IPC.tabLoadingChanged, cb),
    onAudibleChanged: (cb: (ev: { tabId: string; audible: boolean; muted: boolean }) => void) => on<[{ tabId: string; audible: boolean; muted: boolean }]>(IPC.tabAudibleChanged, cb),
    onSecurityChanged: (cb: (ev: { tabId: string; security: TabState['security'] }) => void) => on<[{ tabId: string; security: TabState['security'] }]>(IPC.tabSecurityChanged, cb),
    onCountersChanged: (cb: (ev: { tabId: string; counters: ShieldCounters }) => void) => on<[{ tabId: string; counters: ShieldCounters }]>(IPC.tabCountersChanged, cb),
    onDownloadRequested: (cb: (ev: { tabId: string; url: string; filename?: string }) => void) => on<[{ tabId: string; url: string; filename?: string }]>(IPC.tabDownloadRequested, cb),
    onFoundInPage: (cb: (tabId: string, result: FoundInPageResult) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, tabId: string, result: FoundInPageResult) => cb(tabId, result);
      ipcRenderer.on(IPC.tabFoundInPage, listener);
      return () => ipcRenderer.removeListener(IPC.tabFoundInPage, listener);
    },
  },
  groups: {
    create: (windowId: string, name: string, color: string, tabIds?: string[]) => invoke<TabGroup>(IPC.groupCreate, windowId, name, color, tabIds),
    update: (groupId: string, patch: Partial<Pick<TabGroup, 'name' | 'color' | 'collapsed'>>) => invoke<TabGroup | null>(IPC.groupUpdate, groupId, patch),
    remove: (groupId: string) => invoke<void>(IPC.groupDelete, groupId),
    list: () => invoke<TabGroup[]>(IPC.groupList),
    assign: (tabId: string, groupId: string | null) => invoke<void>(IPC.groupAssign, tabId, groupId),
    onChanged: (cb: (groups: TabGroup[]) => void) => on<[TabGroup[]]>(IPC.groupChanged, cb),
  },
  address: {
    resolve: (query: string, opts?: { searchEngineId?: string; customSearchUrl?: string }) => invoke<{ url: string; isSearch: boolean }>(IPC.addressResolve, query, opts),
    suggest: (query: string) => invoke<AddressSuggestion[]>(IPC.addressSuggest, query),
  },
  bookmarks: {
    list: () => invoke<Bookmark[]>(IPC.bookmarksList),
    add: (input: { url: string; title: string; folder?: string | null; favicon?: string | null }) => invoke<Bookmark>(IPC.bookmarksAdd, input),
    remove: (id: string) => invoke<void>(IPC.bookmarksRemove, id),
    update: (id: string, patch: Partial<Pick<Bookmark, 'url' | 'title' | 'folder' | 'order'>>) => invoke<Bookmark | null>(IPC.bookmarksUpdate, id, patch),
    reorder: (ids: string[]) => invoke<void>(IPC.bookmarksReorder, ids),
    toggleForTab: (tabId: string) => invoke<{ bookmarked: boolean; bookmark?: Bookmark }>(IPC.bookmarksToggleForTab, tabId),
    isBookmarked: (url: string) => invoke<Bookmark | null>(IPC.bookmarksIsBookmarked, url),
    import: (path?: string) => invoke<ImportSummary>(IPC.bookmarksImport, path),
    export: () => invoke<string | null>(IPC.bookmarksExport),
    onChanged: (cb: (b: Bookmark[]) => void) => on<[Bookmark[]]>(IPC.bookmarksChanged, cb),
  },
  history: {
    list: (opts?: { limit?: number; offset?: number }) => invoke<HistoryEntry[]>(IPC.historyList, opts),
    search: (query: string, limit?: number) => invoke<HistoryEntry[]>(IPC.historySearch, query, limit),
    remove: (id: string) => invoke<void>(IPC.historyDelete, id),
    removeRange: (start: number, end: number) => invoke<number>(IPC.historyDeleteRange, start, end),
    clear: () => invoke<void>(IPC.historyClear),
    onChanged: (cb: () => void) => on<[]>(IPC.historyChanged, cb),
  },
  downloads: {
    list: () => invoke<DownloadItem[]>(IPC.downloadsList),
    pause: (id: string) => invoke<void>(IPC.downloadsPause, id),
    resume: (id: string) => invoke<void>(IPC.downloadsResume, id),
    cancel: (id: string) => invoke<void>(IPC.downloadsCancel, id),
    retry: (id: string) => invoke<void>(IPC.downloadsRetry, id),
    remove: (id: string) => invoke<void>(IPC.downloadsRemove, id),
    clear: () => invoke<void>(IPC.downloadsClear),
    open: (id: string) => invoke<void>(IPC.downloadsOpen, id),
    show: (id: string) => invoke<void>(IPC.downloadsShow, id),
    onChanged: (cb: (items: DownloadItem[]) => void) => on<[DownloadItem[]]>(IPC.downloadsChanged, cb),
    onUpdated: (cb: (item: DownloadItem) => void) => on<[DownloadItem]>(IPC.downloadsUpdated, cb),
  },
  settings: {
    get: () => invoke<Settings>(IPC.settingsGet),
    set: (patch: Partial<Settings>) => invoke<Settings>(IPC.settingsSet, patch),
    reset: () => invoke<Settings>(IPC.settingsReset),
    onChanged: (cb: (s: Settings) => void) => on<[Settings]>(IPC.settingsChanged, cb),
  },
  shields: {
    siteReport: (origin: string) => invoke<ShieldSiteReport>(IPC.shieldsSiteReport, origin),
    setSite: (origin: string, patch: Partial<ShieldSiteSettings>) => invoke<ShieldSiteReport>(IPC.shieldsSetSite, origin, patch),
    resetSite: (origin: string) => invoke<ShieldSiteReport>(IPC.shieldsResetSite, origin),
    resetAllSites: () => invoke<void>(IPC.shieldsResetAllSites),
    toggle: (tabId: string, enabled: boolean) => invoke<ShieldSiteReport | null>(IPC.shieldsToggle, tabId, enabled),
    setLevel: (origin: string, level: ShieldLevel) => invoke<ShieldSiteReport>(IPC.shieldsSetSite, origin, { level }),
    report: (tabId: string) => invoke<ShieldCounters>(IPC.shieldsReport, tabId),
    lists: () => invoke<FilterList[]>(IPC.shieldsLists),
    setListEnabled: (id: string, enabled: boolean) => invoke<FilterList[]>(IPC.shieldsSetListEnabled, id, enabled),
    updateLists: () => invoke<FilterList[]>(IPC.shieldsUpdateLists),
    onChanged: (cb: (ev: { origin: string; report: ShieldSiteReport }) => void) => on<[{ origin: string; report: ShieldSiteReport }]>(IPC.shieldsChanged, cb),
    onListsChanged: (cb: (lists: FilterList[]) => void) => on<[FilterList[]]>(IPC.shieldsListsChanged, cb),
  },
  permissions: {
    list: () => invoke<PermissionRecord[]>(IPC.permissionsList),
    set: (origin: string, permission: string, decision: 'allow' | 'deny' | 'ask') => invoke<void>(IPC.permissionsSet, origin, permission, decision),
    clear: (origin?: string) => invoke<void>(IPC.permissionsClear, origin),
    onRequest: (cb: (req: PermissionRequestPayload) => void) => on<[PermissionRequestPayload]>(IPC.permissionsPending, cb),
    respond: (id: string, decision: 'allow' | 'deny', remember: boolean) => invoke<void>(IPC.permissionsRespond, id, decision, remember),
  },
  privacy: {
    clear: (opts: ClearBrowsingDataOptions) => invoke<void>(IPC.privacyClear, opts),
  },
  vault: {
    status: () => invoke<VaultStatus>(IPC.vaultStatus),
    init: (masterPassword: string) => invoke<{ recoveryCode: string }>(IPC.vaultInit, masterPassword),
    unlock: (masterPassword: string) => invoke<VaultStatus>(IPC.vaultUnlock, masterPassword),
    lock: () => invoke<void>(IPC.vaultLock),
    recover: (recoveryCode: string, newPassword: string) => invoke<void>(IPC.vaultRecover, recoveryCode, newPassword),
    changePassword: (current: string, next: string) => invoke<void>(IPC.vaultChangePassword, current, next),
    entries: () => invoke<VaultEntrySummary[]>(IPC.vaultEntries),
    getEntry: (id: string) => invoke<VaultEntry | null>(IPC.vaultGetEntry, id),
    addEntry: (input: { title: string; username: string; password: string; url?: string; notes?: string; folder?: string }) => invoke<VaultEntry>(IPC.vaultAddEntry, input),
    updateEntry: (id: string, patch: Partial<Pick<VaultEntry, 'title' | 'username' | 'password' | 'url' | 'notes' | 'folder'>>) => invoke<VaultEntry>(IPC.vaultUpdateEntry, id, patch),
    deleteEntry: (id: string) => invoke<void>(IPC.vaultDeleteEntry, id),
    generate: (opts: PasswordGeneratorOptions) => invoke<string>(IPC.vaultGenerate, opts),
    findForUrl: (url: string) => invoke<VaultEntrySummary[]>(IPC.vaultFindForUrl, url),
    copyPassword: (id: string) => invoke<void>(IPC.vaultCopyPassword, id),
    copyUsername: (id: string) => invoke<void>(IPC.vaultCopyUsername, id),
    importCsv: (csv: string) => invoke<ImportSummary>(IPC.vaultImportCsv, csv),
    exportCsv: () => invoke<string | null>(IPC.vaultExportCsv),
    exportBackup: () => invoke<string | null>(IPC.vaultExportBackup),
    setAutoLock: (minutes: number) => invoke<void>(IPC.vaultSetAutoLock, minutes),
    onChanged: (cb: (s: VaultStatus) => void) => on<[VaultStatus]>(IPC.vaultChanged, cb),
    onLocked: (cb: () => void) => on<[]>(IPC.vaultLocked, cb),
  },
  sync: {
    status: () => invoke<SyncStatus>(IPC.syncStatus),
    account: () => invoke<GoogleAccountInfo>(IPC.syncAccount),
    connect: () => invoke<SyncStatus>(IPC.syncConnect),
    disconnect: (opts?: { deleteRemote?: boolean }) => invoke<SyncStatus>(IPC.syncDisconnect, opts),
    now: () => invoke<SyncStatus>(IPC.syncNow),
    configure: (opts: { clientId?: string; history?: boolean; openTabs?: boolean; mods?: boolean; intervalMinutes?: number }) => invoke<SyncStatus>(IPC.syncConfigure, opts),
    onChanged: (cb: (s: SyncStatus) => void) => on<[SyncStatus]>(IPC.syncChanged, cb),
  },
  extensions: {
    list: () => invoke<InstalledExtension[]>(IPC.extensionsList),
    installWebStore: (input: string) => invoke<ExtensionInstallResult>(IPC.extensionsInstallWebStore, input),
    installFile: () => invoke<ExtensionInstallResult | null>(IPC.extensionsInstallFile),
    loadUnpacked: () => invoke<ExtensionInstallResult | null>(IPC.extensionsLoadUnpacked),
    remove: (id: string) => invoke<void>(IPC.extensionsRemove, id),
    setEnabled: (id: string, enabled: boolean) => invoke<void>(IPC.extensionsSetEnabled, id, enabled),
    openPopup: (id: string, anchor: { x: number; y: number; width: number; height: number }) => invoke<boolean>(IPC.extensionsOpenPopup, id, anchor),
    onChanged: (cb: (list: InstalledExtension[]) => void) => on<[InstalledExtension[]]>(IPC.extensionsChanged, cb),
  },
  mods: {
    list: () => invoke<InstalledMod[]>(IPC.modsList),
    installFile: (path?: string) => invoke<ModImportResult | null>(IPC.modsInstallFile, path),
    installUrl: (url: string) => invoke<ModImportResult>(IPC.modsInstallFromUrl, url),
    uninstall: (id: string) => invoke<void>(IPC.modsUninstall, id),
    setEnabled: (id: string, enabled: boolean) => invoke<void>(IPC.modsSetEnabled, id, enabled),
    activate: (id: string | null) => invoke<void>(IPC.modsActivate, id),
    getManifest: (id: string) => invoke<ModManifest | null>(IPC.modsGetManifest, id),
    export: (id: string, dest?: string) => invoke<string | null>(IPC.modsExport, id, dest),
    readAsset: (modId: string, relativePath: string) => invoke<string | null>(IPC.modsReadAsset, modId, relativePath),
    onChanged: (cb: (mods: InstalledMod[]) => void) => on<[InstalledMod[]]>(IPC.modsChanged, cb),
  },
  media: {
    list: () => invoke<MediaInfo[]>(IPC.mediaList),
    command: (tabId: string, command: MediaCommandPayload) => invoke<void>(IPC.mediaCommand, tabId, command),
    setSiteMuted: (site: string, muted: boolean) => invoke<void>(IPC.mediaSetSiteMuted, site, muted),
    sitePrefs: () => invoke<Record<string, { muted: boolean }>>(IPC.mediaSitePrefs),
    onChanged: (cb: (items: MediaInfo[]) => void) => on<[MediaInfo[]]>(IPC.mediaChanged, cb),
  },
  miniPlayer: {
    open: (tabId: string) => invoke<void>(IPC.miniPlayerOpen, tabId),
    close: () => invoke<void>(IPC.miniPlayerClose),
    setBounds: (bounds: { x: number; y: number; width: number; height: number }) => invoke<void>(IPC.miniPlayerSetBounds, bounds),
    pin: (pinned: boolean) => invoke<void>(IPC.miniPlayerPin, pinned),
    dockToCorner: (corner: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right') => invoke<void>(IPC.miniPlayerDockToCorner, corner),
    state: () => invoke<{ open: boolean; tabId: string | null; pinned: boolean }>(IPC.miniPlayerState),
    onChanged: (cb: (s: { open: boolean; tabId: string | null; pinned: boolean }) => void) => on<[{ open: boolean; tabId: string | null; pinned: boolean }]>(IPC.miniPlayerChanged, cb),
  },
  sidebarApps: {
    list: () => invoke<SidebarApp[]>(IPC.sidebarAppsList),
    add: (app: { name: string; url: string; icon?: string; notifications?: boolean }) => invoke<SidebarApp>(IPC.sidebarAppsAdd, app),
    update: (id: string, patch: Partial<SidebarApp>) => invoke<SidebarApp | null>(IPC.sidebarAppsUpdate, id, patch),
    remove: (id: string) => invoke<void>(IPC.sidebarAppsRemove, id),
    reorder: (ids: string[]) => invoke<void>(IPC.sidebarAppsReorder, ids),
    open: (id: string) => invoke<void>(IPC.sidebarAppsOpen, id),
    close: (id: string) => invoke<void>(IPC.sidebarAppsClose, id),
    active: () => invoke<string | null>(IPC.sidebarAppsActive),
    onChanged: (cb: (apps: SidebarApp[]) => void) => on<[SidebarApp[]]>(IPC.sidebarAppsChanged, cb),
    onActive: (cb: (appId: string | null) => void) => on<[string | null]>(IPC.sidebarAppsActive, cb),
  },
  control: {
    metrics: () => invoke<{ tabs: { tabId: string; memoryMB: number; cpuPercent: number; url: string; title: string; sleeping: boolean }[]; totalMemoryMB: number; totalCpuPercent: number; processCount: number }>(IPC.controlMetrics),
    killTab: (tabId: string) => invoke<void>(IPC.controlKillTab, tabId),
    memoryInfo: () => invoke<{ totalMB: number; freeMB: number; usedPercent: number }>(IPC.controlMemoryInfo),
    onMetrics: (cb: (m: unknown) => void) => on<[unknown]>(IPC.controlMetricsChanged, cb),
  },
  newTab: {
    shortcuts: () => invoke<NewTabShortcut[]>(IPC.newTabShortcuts),
    addShortcut: (s: { title: string; url: string }) => invoke<NewTabShortcut>(IPC.newTabAddShortcut, s),
    removeShortcut: (id: string) => invoke<void>(IPC.newTabRemoveShortcut, id),
  },
  import: {
    detect: () => invoke<DetectedBrowser[]>(IPC.importDetect),
    run: (browserId: string, opts: { passwords: boolean; bookmarks: boolean; history: boolean }) => invoke<ImportSummary>(IPC.importRun, browserId, opts),
  },
  engine: {
    info: () => invoke(IPC.engineInfo),
  },
  ui: {
    onCommand: (cb: (payload: import('../shared/ipc').UiCommand) => void) => on<[import('../shared/ipc').UiCommand]>(IPC.uiCommand, cb),
  },
  chrome: {
    setMetrics: (height: number, overlay: number | 'full') => invoke<void>(IPC.chromeMetrics, height, overlay),
    onWindowHeight: (cb: (height: number) => void) => on<[number]>(IPC.chromeWindowHeight, cb),
  },
  rail: {
    setPanelWidth: (width: number) => invoke<void>(IPC.railPanelSet, width),
  },
};

function exposeApi(): void {
  try {
    contextBridge.exposeInMainWorld('feverdream', api);
  } catch (err) {
    // When contextIsolation is disabled (never in production) fall back to a global.
    (globalThis as unknown as { feverdream: typeof api }).feverdream = api;
    console.error('[preload/chrome] exposeInMainWorld failed', err);
  }
}

// Expose to browser chrome (loaded with ?chrome=1) and to internal
// feverdream:// pages (which use this preload through tab.ts). Web pages
// never get the API because tab.ts imports this module under an http(s)
// URL where neither condition holds, and the content preload does not
// reference it at all.
const isFeverDreamInternal = location.protocol === 'feverdream:';
const isChromeView = location.search.includes('chrome=1') || /\/renderer\/index\.html$/.test(location.pathname);
if (isFeverDreamInternal || isChromeView) {
  exposeApi();
}
export { api as feverDreamApi };

export type { BrowsingDataTarget, DetectedBrowser, ModImportResult, PermissionRequestPayload };
