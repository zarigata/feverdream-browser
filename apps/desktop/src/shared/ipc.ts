// IPC channel names and the typed API exposed to the chrome renderer as
// `window.feverdream` by src/preload/chrome.ts.
import type {
  Bookmark,
  ClearBrowsingDataOptions,
  DownloadItem,
  EngineInfo,
  FilterList,
  GoogleAccountInfo,
  HistoryEntry,
  ImportSummary,
  InstalledMod,
  InstalledExtension,
  ExtensionInstallResult,
  MediaInfo,
  ModManifest,
  NewTabShortcut,
  PasswordGeneratorOptions,
  PermissionRecord,
  Settings,
  ShieldCounters,
  ShieldLevel,
  ShieldSiteReport,
  SidebarApp,
  SyncStatus,
  TabGroup,
  TabState,
  UpdateStatus,
  VaultEntry,
  VaultEntrySummary,
  VaultStatus,
  WindowState,
  AppNotification,
} from './types';

export const IPC = {
  // app / window
  appInfo: 'app:info',
  appOpenExternal: 'app:open-external',
  appOpenPath: 'app:open-path',
  appShowItemInFolder: 'app:show-item-in-folder',
  appQuit: 'app:quit',
  appRelaunch: 'app:relaunch',
  appReload: 'app:reload',
  appCheckUpdate: 'app:check-update',
  appInstallUpdate: 'app:install-update',
  appUpdateStatus: 'app:update-status',
  appNotification: 'app:notification',
  appNotificationDismiss: 'app:notification-dismiss',
  appNotificationsPending: 'app:notifications-pending',
  // windows
  windowCreate: 'window:create',
  windowClose: 'window:close',
  windowMinimize: 'window:minimize',
  windowToggleMaximize: 'window:toggle-maximize',
  windowToggleFullscreen: 'window:toggle-fullscreen',
  windowFocus: 'window:focus',
  windowList: 'window:list',
  windowState: 'window:state',
  windowStateChanged: 'window:state-changed',
  // tabs
  tabCreate: 'tab:create',
  tabClose: 'tab:close',
  tabActivate: 'tab:activate',
  tabNavigate: 'tab:navigate',
  tabGoBack: 'tab:go-back',
  tabGoForward: 'tab:go-forward',
  tabReload: 'tab:reload',
  tabStop: 'tab:stop',
  tabSetMuted: 'tab:set-muted',
  tabSetPinned: 'tab:set-pinned',
  tabSetZoom: 'tab:set-zoom',
  tabDuplicate: 'tab:duplicate',
  tabMove: 'tab:move',
  tabReorder: 'tab:reorder',
  tabOpenDevTools: 'tab:open-devtools',
  tabToggleDevTools: 'tab:toggle-devtools',
  tabFind: 'tab:find',
  tabFindStop: 'tab:find-stop',
  tabFoundInPage: 'tab:found-in-page',
  tabPrint: 'tab:print',
  tabViewSource: 'tab:view-source',
  tabSleep: 'tab:sleep',
  tabWake: 'tab:wake',
  tabSleepAllInactive: 'tab:sleep-all-inactive',
  tabList: 'tab:list',
  tabGet: 'tab:get',
  tabState: 'tab:state',
  tabStateChanged: 'tab:state-changed',
  tabCreated: 'tab:created',
  tabClosed: 'tab:closed',
  tabActivated: 'tab:activated',
  tabMoved: 'tab:moved',
  tabTitleChanged: 'tab:title-changed',
  tabFaviconChanged: 'tab:favicon-changed',
  tabUrlChanged: 'tab:url-changed',
  tabLoadingChanged: 'tab:loading-changed',
  tabAudibleChanged: 'tab:audible-changed',
  tabSecurityChanged: 'tab:security-changed',
  tabCountersChanged: 'tab:counters-changed',
  tabDownloadRequested: 'tab:download-requested',
  tabCloseOthers: 'tab:close-others',
  tabCloseToRight: 'tab:close-to-right',
  tabReopenClosed: 'tab:reopen-closed',
  // tab groups
  groupCreate: 'group:create',
  groupUpdate: 'group:update',
  groupDelete: 'group:delete',
  groupList: 'group:list',
  groupAssign: 'group:assign',
  groupChanged: 'group:changed',
  // navigation / address bar
  addressResolve: 'address:resolve',
  addressSuggest: 'address:suggest',
  navStateChanged: 'nav:state-changed',
  // bookmarks
  bookmarksList: 'bookmarks:list',
  bookmarksAdd: 'bookmarks:add',
  bookmarksRemove: 'bookmarks:remove',
  bookmarksUpdate: 'bookmarks:update',
  bookmarksReorder: 'bookmarks:reorder',
  bookmarksToggleForTab: 'bookmarks:toggle-for-tab',
  bookmarksIsBookmarked: 'bookmarks:is-bookmarked',
  bookmarksImport: 'bookmarks:import',
  bookmarksExport: 'bookmarks:export',
  bookmarksChanged: 'bookmarks:changed',
  // history
  historyList: 'history:list',
  historySearch: 'history:search',
  historyDelete: 'history:delete',
  historyDeleteRange: 'history:delete-range',
  historyClear: 'history:clear',
  historyChanged: 'history:changed',
  // downloads
  downloadsList: 'downloads:list',
  downloadsPause: 'downloads:pause',
  downloadsResume: 'downloads:resume',
  downloadsCancel: 'downloads:cancel',
  downloadsRetry: 'downloads:retry',
  downloadsRemove: 'downloads:remove',
  downloadsClear: 'downloads:clear',
  downloadsOpen: 'downloads:open',
  downloadsShow: 'downloads:show',
  downloadsChanged: 'downloads:changed',
  downloadsUpdated: 'downloads:updated',
  // settings
  settingsGet: 'settings:get',
  settingsSet: 'settings:set',
  settingsReset: 'settings:reset',
  settingsChanged: 'settings:changed',
  // shields
  shieldsSiteReport: 'shields:site-report',
  shieldsSetSite: 'shields:set-site',
  shieldsResetSite: 'shields:reset-site',
  shieldsResetAllSites: 'shields:reset-all-sites',
  shieldsToggle: 'shields:toggle',
  shieldsReport: 'shields:report',
  shieldsLists: 'shields:lists',
  shieldsSetListEnabled: 'shields:set-list-enabled',
  shieldsUpdateLists: 'shields:update-lists',
  shieldsChanged: 'shields:changed',
  shieldsListsChanged: 'shields:lists-changed',
  // permissions
  permissionsList: 'permissions:list',
  permissionsSet: 'permissions:set',
  permissionsClear: 'permissions:clear',
  permissionsRequest: 'permissions:request',
  permissionsPending: 'permissions:pending',
  permissionsResolved: 'permissions:resolved',
  permissionsRespond: 'permissions:respond',
  // privacy / browsing data
  privacyClear: 'privacy:clear',
  privacyClearCompleted: 'privacy:clear-completed',
  // vault
  vaultStatus: 'vault:status',
  vaultInit: 'vault:init',
  vaultUnlock: 'vault:unlock',
  vaultLock: 'vault:lock',
  vaultRecover: 'vault:recover',
  vaultChangePassword: 'vault:change-password',
  vaultEntries: 'vault:entries',
  vaultGetEntry: 'vault:get-entry',
  vaultAddEntry: 'vault:add-entry',
  vaultUpdateEntry: 'vault:update-entry',
  vaultDeleteEntry: 'vault:delete-entry',
  vaultGenerate: 'vault:generate',
  vaultFindForUrl: 'vault:find-for-url',
  vaultCopyPassword: 'vault:copy-password',
  vaultCopyUsername: 'vault:copy-username',
  vaultImportCsv: 'vault:import-csv',
  vaultExportCsv: 'vault:export-csv',
  vaultExportBackup: 'vault:export-backup',
  vaultSetAutoLock: 'vault:set-auto-lock',
  vaultChanged: 'vault:changed',
  vaultLocked: 'vault:locked',
  // sync
  syncStatus: 'sync:status',
  syncConnect: 'sync:connect',
  syncDisconnect: 'sync:disconnect',
  syncNow: 'sync:now',
  syncConfigure: 'sync:configure',
  syncChanged: 'sync:changed',
  syncAccount: 'sync:account',
  // mods / customization
  extensionsList: 'extensions:list',
  extensionsInstallWebStore: 'extensions:install-webstore',
  extensionsInstallFile: 'extensions:install-file',
  extensionsLoadUnpacked: 'extensions:load-unpacked',
  extensionsRemove: 'extensions:remove',
  extensionsSetEnabled: 'extensions:set-enabled',
  extensionsOpenPopup: 'extensions:open-popup',
  extensionsChanged: 'extensions:changed',
  modsList: 'mods:list',
  modsInstallFile: 'mods:install-file',
  modsInstallFromUrl: 'mods:install-from-url',
  modsUninstall: 'mods:uninstall',
  modsSetEnabled: 'mods:set-enabled',
  modsActivate: 'mods:activate',
  modsGetManifest: 'mods:get-manifest',
  modsExport: 'mods:export',
  modsReadAsset: 'mods:read-asset',
  modsChanged: 'mods:changed',
  modsImportResult: 'mods:import-result',
  // media
  mediaList: 'media:list',
  mediaCommand: 'media:command',
  mediaChanged: 'media:changed',
  mediaSetSiteMuted: 'media:set-site-muted',
  mediaSitePrefs: 'media:site-prefs',
  // mini player
  miniPlayerOpen: 'miniplayer:open',
  miniPlayerClose: 'miniplayer:close',
  miniPlayerSetBounds: 'miniplayer:set-bounds',
  miniPlayerPin: 'miniplayer:pin',
  miniPlayerState: 'miniplayer:state',
  miniPlayerChanged: 'miniplayer:changed',
  miniPlayerDockToCorner: 'miniplayer:dock-to-corner',
  // sidebar apps
  sidebarAppsList: 'sidebar:apps-list',
  sidebarAppsAdd: 'sidebar:apps-add',
  sidebarAppsUpdate: 'sidebar:apps-update',
  sidebarAppsRemove: 'sidebar:apps-remove',
  sidebarAppsReorder: 'sidebar:apps-reorder',
  sidebarAppsOpen: 'sidebar:apps-open',
  sidebarAppsClose: 'sidebar:apps-close',
  sidebarAppsActive: 'sidebar:apps-active',
  sidebarAppsChanged: 'sidebar:apps-changed',
  // resource control
  controlMetrics: 'control:metrics',
  controlMetricsChanged: 'control:metrics-changed',
  controlKillTab: 'control:kill-tab',
  controlMemoryInfo: 'control:memory-info',
  // new tab
  newTabShortcuts: 'newtab:shortcuts',
  newTabAddShortcut: 'newtab:add-shortcut',
  newTabRemoveShortcut: 'newtab:remove-shortcut',
  // import / misc
  importFromBrowser: 'import:from-browser',
  importDetect: 'import:detect',
  importRun: 'import:run',
  engineInfo: 'engine:info',
  // rail drawer: rail renderer tells main how wide its open flyout drawer is
  railPanelSet: 'rail:panel-set',
  chromeMetrics: 'chrome:metrics',
  chromeWindowHeight: 'chrome:window-height',
  // ui commands pushed from main (menu accelerators, shortcuts)
  uiCommand: 'ui:command',
  // content bridge (preload/content.ts -> main)
  contentBootstrap: 'content:bootstrap',
  contentReportMedia: 'content:media-state',
  contentMediaCommand: 'content:media-command',
  contentPasswordCaptured: 'content:password-captured',
  contentCosmeticsSync: 'content:cosmetics-sync',
  contentAutofillSync: 'content:autofill-sync',
} as const;

export type Unsubscribe = () => void;

export interface PermissionRequestPayload {
  id: string;
  tabId: string | null;
  origin: string;
  permission: string;
  details?: string;
}

export interface FoundInPageResult {
  requestId: number;
  activeMatchOrdinal: number;
  matches: number;
  finalUpdate: boolean;
  selectionArea?: { x: number; y: number; width: number; height: number };
}

export interface PasswordCapturedPayload {
  tabId: string;
  origin: string;
  username: string;
  password: string;
  title: string;
  action: 'save' | 'update';
}

export interface MediaCommandPayload {
  command: 'play' | 'pause' | 'toggle' | 'next' | 'prev' | 'seek' | 'volume' | 'mute';
  value?: number;
}

export interface ModImportResult {
  ok: boolean;
  mod?: InstalledMod;
  error?: string;
}

export interface AddressSuggestion {
  kind: 'search' | 'history' | 'bookmark' | 'url' | 'open-tab';
  title: string;
  url: string;
  favicon?: string | null;
  score?: number;
}

export interface UiCommand {
  cmd: string;
  tabId?: string;
  forward?: boolean;
  [key: string]: unknown;
}

export interface DetectedBrowser {
  id: string;
  name: string;
  path: string;
  profiles: { id: string; name: string }[];
}

export type BrowsingDataTarget = keyof ClearBrowsingDataOptions;

// The chrome renderer calls these via `window.feverdream`.
export interface FeverDreamAPI {
  app: {
    info(): Promise<EngineInfo>;
    openExternal(url: string): Promise<void>;
    openPath(path: string): Promise<string>;
    showItemInFolder(path: string): Promise<void>;
    quit(): Promise<void>;
    relaunch(): Promise<void>;
    reload(): Promise<void>;
    checkUpdate(): Promise<void>;
    installUpdate(): Promise<void>;
    onUpdateStatus(cb: (status: UpdateStatus) => void): Unsubscribe;
    onNotification(cb: (n: AppNotification) => void): Unsubscribe;
    dismissNotification(id: string): Promise<void>;
    /** Notices raised before the chrome UI could listen (e.g. a quarantined database). */
    pendingNotifications(): Promise<AppNotification[]>;
  };
  window: {
    create(opts?: { private?: boolean; url?: string }): Promise<string>;
    close(windowId?: string): Promise<void>;
    minimize(windowId?: string): Promise<void>;
    toggleMaximize(windowId?: string): Promise<void>;
    toggleFullscreen(windowId?: string): Promise<void>;
    focus(windowId: string): Promise<void>;
    list(): Promise<WindowState[]>;
    state(windowId?: string): Promise<WindowState | null>;
    onStateChanged(cb: (state: WindowState) => void): Unsubscribe;
  };
  tabs: {
    create(opts?: { url?: string; windowId?: string; active?: boolean; private?: boolean; index?: number }): Promise<TabState>;
    close(tabId: string, windowId?: string): Promise<void>;
    activate(tabId: string, windowId?: string): Promise<void>;
    navigate(tabId: string, url: string): Promise<void>;
    goBack(tabId: string): Promise<void>;
    goForward(tabId: string): Promise<void>;
    reload(tabId: string, ignoreCache?: boolean): Promise<void>;
    stop(tabId: string): Promise<void>;
    setMuted(tabId: string, muted: boolean): Promise<void>;
    setPinned(tabId: string, pinned: boolean): Promise<void>;
    setZoom(tabId: string, factor: number): Promise<void>;
    duplicate(tabId: string): Promise<TabState>;
    move(tabId: string, windowId: string, index?: number): Promise<void>;
    reorder(windowId: string, tabIds: string[]): Promise<void>;
    openDevTools(tabId: string): Promise<void>;
    toggleDevTools(tabId: string): Promise<void>;
    find(tabId: string, text: string, opts?: { forward?: boolean; findNext?: boolean; matchCase?: boolean }): Promise<FoundInPageResult>;
    findStop(tabId: string, action?: 'clearSelection' | 'keepSelection' | 'activateSelection'): Promise<void>;
    print(tabId: string): Promise<void>;
    viewSource(tabId: string): Promise<void>;
    sleep(tabId: string): Promise<void>;
    wake(tabId: string): Promise<void>;
    sleepAllInactive(windowId?: string): Promise<number>;
    list(windowId?: string): Promise<TabState[]>;
    get(tabId: string): Promise<TabState | null>;
    closeOthers(tabId: string): Promise<void>;
    closeToRight(tabId: string): Promise<void>;
    reopenClosed(): Promise<void>;
    onStateChanged(cb: (tab: TabState) => void): Unsubscribe;
    onCreated(cb: (tab: TabState) => void): Unsubscribe;
    onClosed(cb: (ev: { tabId: string; windowId: string; nextActiveTabId: string | null }) => void): Unsubscribe;
    onActivated(cb: (ev: { tabId: string; windowId: string; previousTabId: string | null }) => void): Unsubscribe;
    onMoved(cb: (ev: { tabIds: string[]; windowId: string }) => void): Unsubscribe;
    onTitleChanged(cb: (ev: { tabId: string; title: string }) => void): Unsubscribe;
    onFaviconChanged(cb: (ev: { tabId: string; favicon: string | null }) => void): Unsubscribe;
    onUrlChanged(cb: (ev: { tabId: string; url: string }) => void): Unsubscribe;
    onLoadingChanged(cb: (ev: { tabId: string; loading: boolean }) => void): Unsubscribe;
    onAudibleChanged(cb: (ev: { tabId: string; audible: boolean; muted: boolean }) => void): Unsubscribe;
    onSecurityChanged(cb: (ev: { tabId: string; security: TabState['security'] }) => void): Unsubscribe;
    onCountersChanged(cb: (ev: { tabId: string; counters: ShieldCounters }) => void): Unsubscribe;
    onDownloadRequested(cb: (ev: { tabId: string; url: string; filename?: string }) => void): Unsubscribe;
    onFoundInPage(cb: (tabId: string, result: FoundInPageResult) => void): Unsubscribe;
  };
  groups: {
    create(windowId: string, name: string, color: string, tabIds?: string[]): Promise<TabGroup>;
    update(groupId: string, patch: Partial<Pick<TabGroup, 'name' | 'color' | 'collapsed'>>): Promise<TabGroup | null>;
    remove(groupId: string): Promise<void>;
    list(): Promise<TabGroup[]>;
    assign(tabId: string, groupId: string | null): Promise<void>;
    onChanged(cb: (groups: TabGroup[]) => void): Unsubscribe;
  };
  address: {
    resolve(query: string, opts?: { searchEngineId?: string; customSearchUrl?: string }): Promise<{ url: string; isSearch: boolean }>;
    suggest(query: string): Promise<AddressSuggestion[]>;
  };
  bookmarks: {
    list(): Promise<Bookmark[]>;
    add(input: { url: string; title: string; folder?: string | null; favicon?: string | null }): Promise<Bookmark>;
    remove(id: string): Promise<void>;
    update(id: string, patch: Partial<Pick<Bookmark, 'url' | 'title' | 'folder' | 'order'>>): Promise<Bookmark | null>;
    reorder(ids: string[]): Promise<void>;
    toggleForTab(tabId: string): Promise<{ bookmarked: boolean; bookmark?: Bookmark }>;
    isBookmarked(url: string): Promise<Bookmark | null>;
    import(path?: string): Promise<ImportSummary>;
    export(): Promise<string | null>;
    onChanged(cb: (bookmarks: Bookmark[]) => void): Unsubscribe;
  };
  history: {
    list(opts?: { limit?: number; offset?: number }): Promise<HistoryEntry[]>;
    search(query: string, limit?: number): Promise<HistoryEntry[]>;
    remove(id: string): Promise<void>;
    removeRange(start: number, end: number): Promise<number>;
    clear(): Promise<void>;
    onChanged(cb: () => void): Unsubscribe;
  };
  downloads: {
    list(): Promise<DownloadItem[]>;
    pause(id: string): Promise<void>;
    resume(id: string): Promise<void>;
    cancel(id: string): Promise<void>;
    retry(id: string): Promise<void>;
    remove(id: string): Promise<void>;
    clear(): Promise<void>;
    open(id: string): Promise<void>;
    show(id: string): Promise<void>;
    onChanged(cb: (items: DownloadItem[]) => void): Unsubscribe;
    onUpdated(cb: (item: DownloadItem) => void): Unsubscribe;
  };
  settings: {
    get(): Promise<Settings>;
    set(patch: Partial<Settings>): Promise<Settings>;
    reset(): Promise<Settings>;
    onChanged(cb: (settings: Settings) => void): Unsubscribe;
  };
  shields: {
    siteReport(origin: string): Promise<ShieldSiteReport>;
    setSite(origin: string, patch: Partial<ShieldSiteReport['settings']>): Promise<ShieldSiteReport>;
    resetSite(origin: string): Promise<ShieldSiteReport>;
    resetAllSites(): Promise<void>;
    toggle(tabId: string, enabled: boolean): Promise<ShieldSiteReport | null>;
    setLevel(origin: string, level: ShieldLevel): Promise<ShieldSiteReport>;
    report(tabId: string): Promise<ShieldCounters>;
    lists(): Promise<FilterList[]>;
    setListEnabled(id: string, enabled: boolean): Promise<FilterList[]>;
    updateLists(): Promise<FilterList[]>;
    onChanged(cb: (ev: { origin: string; report: ShieldSiteReport }) => void): Unsubscribe;
    onListsChanged(cb: (lists: FilterList[]) => void): Unsubscribe;
  };
  permissions: {
    list(): Promise<PermissionRecord[]>;
    set(origin: string, permission: string, decision: 'allow' | 'deny' | 'ask'): Promise<void>;
    clear(origin?: string): Promise<void>;
    onRequest(cb: (req: PermissionRequestPayload) => void): Unsubscribe;
    onResolved(cb: (ev: { id: string }) => void): Unsubscribe;
    respond(id: string, decision: 'allow' | 'deny', remember: boolean): Promise<void>;
  };
  privacy: {
    clear(opts: ClearBrowsingDataOptions): Promise<void>;
  };
  vault: {
    status(): Promise<VaultStatus>;
    init(masterPassword: string): Promise<{ recoveryCode: string }>;
    unlock(masterPassword: string): Promise<VaultStatus>;
    lock(): Promise<void>;
    recover(recoveryCode: string, newPassword: string): Promise<void>;
    changePassword(current: string, next: string): Promise<void>;
    entries(): Promise<VaultEntrySummary[]>;
    getEntry(id: string): Promise<VaultEntry | null>;
    addEntry(input: { title: string; username: string; password: string; url?: string; notes?: string; folder?: string }): Promise<VaultEntry>;
    updateEntry(id: string, patch: Partial<Pick<VaultEntry, 'title' | 'username' | 'password' | 'url' | 'notes' | 'folder'>>): Promise<VaultEntry>;
    deleteEntry(id: string): Promise<void>;
    generate(opts: PasswordGeneratorOptions): Promise<string>;
    findForUrl(url: string): Promise<VaultEntrySummary[]>;
    copyPassword(id: string): Promise<void>;
    copyUsername(id: string): Promise<void>;
    importCsv(csv: string): Promise<ImportSummary>;
    exportCsv(): Promise<string | null>;
    exportBackup(): Promise<string | null>;
    setAutoLock(minutes: number): Promise<void>;
    onChanged(cb: (status: VaultStatus) => void): Unsubscribe;
    onLocked(cb: () => void): Unsubscribe;
  };
  sync: {
    status(): Promise<SyncStatus>;
    account(): Promise<GoogleAccountInfo>;
    connect(): Promise<SyncStatus>;
    disconnect(opts?: { deleteRemote?: boolean }): Promise<SyncStatus>;
    now(): Promise<SyncStatus>;
    configure(opts: { clientId?: string; history?: boolean; openTabs?: boolean; mods?: boolean; intervalMinutes?: number }): Promise<SyncStatus>;
    onChanged(cb: (status: SyncStatus) => void): Unsubscribe;
  };
  extensions: {
    list(): Promise<InstalledExtension[]>;
    installWebStore(input: string): Promise<ExtensionInstallResult>;
    installFile(): Promise<ExtensionInstallResult | null>;
    loadUnpacked(): Promise<ExtensionInstallResult | null>;
    remove(id: string): Promise<void>;
    setEnabled(id: string, enabled: boolean): Promise<void>;
    /** Anchor is the toolbar button rect in chrome-window CSS pixels. */
    openPopup(id: string, anchor: { x: number; y: number; width: number; height: number }): Promise<boolean>;
    onChanged(cb: (list: InstalledExtension[]) => void): Unsubscribe;
  };
  mods: {
    list(): Promise<InstalledMod[]>;
    installFile(path?: string): Promise<ModImportResult>;
    installUrl(url: string): Promise<ModImportResult>;
    uninstall(id: string): Promise<void>;
    setEnabled(id: string, enabled: boolean): Promise<void>;
    activate(id: string | null): Promise<void>;
    getManifest(id: string): Promise<ModManifest | null>;
    export(id: string, dest?: string): Promise<string | null>;
    readAsset(modId: string, relativePath: string): Promise<string | null>;
    onChanged(cb: (mods: InstalledMod[]) => void): Unsubscribe;
  };
  media: {
    list(): Promise<MediaInfo[]>;
    command(tabId: string, command: MediaCommandPayload): Promise<void>;
    setSiteMuted(site: string, muted: boolean): Promise<void>;
    sitePrefs(): Promise<Record<string, { muted: boolean }>>;
    onChanged(cb: (items: MediaInfo[]) => void): Unsubscribe;
  };
  miniPlayer: {
    open(tabId: string): Promise<void>;
    close(): Promise<void>;
    setBounds(bounds: { x: number; y: number; width: number; height: number }): Promise<void>;
    pin(pinned: boolean): Promise<void>;
    dockToCorner(corner: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'): Promise<void>;
    state(): Promise<{ open: boolean; tabId: string | null; pinned: boolean }>;
    onChanged(cb: (state: { open: boolean; tabId: string | null; pinned: boolean }) => void): Unsubscribe;
  };
  sidebarApps: {
    list(): Promise<SidebarApp[]>;
    add(app: { name: string; url: string; icon?: string; notifications?: boolean }): Promise<SidebarApp>;
    update(id: string, patch: Partial<SidebarApp>): Promise<SidebarApp | null>;
    remove(id: string): Promise<void>;
    reorder(ids: string[]): Promise<void>;
    open(id: string): Promise<void>;
    close(id: string): Promise<void>;
    active(): Promise<string | null>;
    onChanged(cb: (apps: SidebarApp[]) => void): Unsubscribe;
    onActive(cb: (appId: string | null) => void): Unsubscribe;
  };
  control: {
    metrics(): Promise<{ tabs: { tabId: string; memoryMB: number; cpuPercent: number; url: string; title: string }[]; totalMemoryMB: number; totalCpuPercent: number; processCount: number }>;
    killTab(tabId: string): Promise<void>;
    memoryInfo(): Promise<{ totalMB: number; freeMB: number; usedPercent: number }>;
    onMetrics(cb: (metrics: Awaited<ReturnType<FeverDreamAPI['control']['metrics']>>) => void): Unsubscribe;
  };
  newTab: {
    shortcuts(): Promise<NewTabShortcut[]>;
    addShortcut(s: { title: string; url: string }): Promise<NewTabShortcut>;
    removeShortcut(id: string): Promise<void>;
  };
  import: {
    detect(): Promise<DetectedBrowser[]>;
    run(browserId: string, opts: { passwords: boolean; bookmarks: boolean; history: boolean }): Promise<ImportSummary>;
  };
  engine: {
    info(): Promise<EngineInfo>;
  };
  ui: {
    onCommand(cb: (payload: UiCommand) => void): Unsubscribe;
  };
  chrome: {
    /** Reports the strip height and how far popovers extend below it. */
    setMetrics(height: number, overlay: number | 'full'): Promise<void>;
    /** Window content height, pushed on change; popovers cap their height with it. */
    onWindowHeight(cb: (height: number) => void): Unsubscribe;
  };
  rail: {
    setPanelWidth(width: number): Promise<void>;
  };
}

// Global augmentation for renderer code.
declare global {
  interface Window {
    feverdream: FeverDreamAPI;
  }
}
