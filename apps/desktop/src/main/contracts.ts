// Service contracts shared by the main-process modules. Agents implement these
// interfaces; ipc.ts and index.ts program against them.
import type { BrowserWindow, WebContents, WebContentsView } from 'electron';
import type {
  Bookmark,
  ClearBrowsingDataOptions,
  DownloadItem,
  FilterList,
  GoogleAccountInfo,
  HistoryEntry,
  ImportSummary,
  InstalledMod,
  MediaInfo,
  ModManifest,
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
import type { EventBus } from './events';
import type { Db } from './db';
import type { StateFile } from './state';
import type { PermissionRequestPayload, MediaCommandPayload, AddressSuggestion, DetectedBrowser, ModImportResult } from '../shared/ipc';

export interface AppContext {
  bus: EventBus;
  db: Db;
  settings: SettingsService;
  windows: WindowManagerContract;
  tabs: TabManagerContract;
  shields: ShieldsServiceContract;
  permissions: PermissionServiceContract;
  bookmarks: BookmarksRepoContract;
  history: HistoryRepoContract;
  downloads: DownloadsRepoContract;
  shortcuts: ShortcutsRepoContract;
  groups: GroupsRepoContract;
  sidebar: SidebarServiceContract;
  vault: VaultServiceContract;
  sync: SyncServiceContract;
  mods: ModsServiceContract;
  media: MediaServiceContract;
  miniPlayer: MiniPlayerContract;
  control: ControlServiceContract;
  importer: ImporterContract;
  settingsPath: string;
}

export interface SettingsService {
  get(): Settings;
  set(patch: Partial<Settings>): Settings;
  reset(): Settings;
  subscribe(cb: (s: Settings, previous: Settings) => void): () => void;
}

export interface WindowManagerContract {
  create(opts?: { private?: boolean; url?: string }): Promise<string>;
  close(windowId?: string): Promise<void>;
  minimize(windowId?: string): Promise<void>;
  toggleMaximize(windowId?: string): Promise<void>;
  toggleFullscreen(windowId?: string): Promise<void>;
  focus(windowId: string): Promise<void>;
  list(): WindowState[];
  state(windowId?: string): WindowState | null;
  broadcast(channel: string, payload: unknown, opts?: { windowId?: string; includeTabs?: boolean }): void;
  getWebContents(windowId: string): WebContents | null;
  getBaseWindow(windowId: string): import('electron').BrowserWindow | import('electron').BaseWindow | null;
  getTabView(tabId: string): WebContentsView | null;
  getActiveWindowId(): string | null;
  /** Resolve an internal feverdream:// URL to the renderer document URL that
   *  loads the internal-pages app (used by tab.ts loadUrl). */
  getInternalDocumentUrl?(url: string): string | null;
  /** Reparent a tab's WebContentsView into the window's BaseWindow (used when
   *  the mini player closes). */
  reattachTabView?(tabId: string, windowId: string): void;
  /** True while a tab's view is hosted by the floating mini player. */
  isTabDetached?(tabId: string): boolean;
  applyLayout(windowId: string): void;
  refreshChrome(windowId?: string): void;
  setFindBar(windowId: string, open: boolean): void;
  isFindBarOpen(windowId: string): boolean;
  /** Widen the rail view into a drawer while a rail flyout is open (0 = closed). */
  setRailPanel(windowId: string, width: number): void;
  openChromeDevTools(windowId?: string): void;
}

export interface TabManagerContract {
  create(windowId: string, opts?: { url?: string; active?: boolean; private?: boolean; index?: number }): Promise<TabState>;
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
  find(tabId: string, text: string, opts?: { forward?: boolean; findNext?: boolean; matchCase?: boolean }): Promise<{ requestId: number; activeMatchOrdinal: number; matches: number; finalUpdate: boolean }>;
  findStop(tabId: string, action?: 'clearSelection' | 'keepSelection' | 'activateSelection'): Promise<void>;
  print(tabId: string): Promise<void>;
  viewSource(tabId: string): Promise<void>;
  sleep(tabId: string): Promise<void>;
  wake(tabId: string): Promise<void>;
  sleepAllInactive(windowId?: string): Promise<number>;
  list(windowId?: string): TabState[];
  get(tabId: string): TabState | null;
  closeOthers(tabId: string): Promise<void>;
  closeToRight(tabId: string): Promise<void>;
  reopenClosed(): void;
  getTabWebContents(tabId: string): WebContents | null;
  incrementTabCounter(tabId: string, category: keyof ShieldCounters): void;
  getTabWebContentsView(tabId: string): WebContentsView | null;
  setGroup(tabId: string, groupId: string | null): Promise<void>;
  setSleepingAllowed(tabId: string, allowed: boolean): void;
  captureState(windowId: string): { url: string; title: string; favicon: string | null; pinned: boolean; muted: boolean; groupId: string | null }[];
  onWindowClosed(windowId: string): void;
  broadcastToTabs?(channel: string, payload: unknown): void;
}

export interface ShieldsServiceContract {
  init(): Promise<void>;
  attachSession(session: Electron.Session, kind: 'normal' | 'private' | 'sidebar'): void;
  siteReport(origin: string): ShieldSiteReport;
  setSite(origin: string, patch: Partial<ShieldSiteSettings>): ShieldSiteReport;
  resetSite(origin: string): ShieldSiteReport;
  resetAllSites(): void;
  toggleForTab(tabId: string, enabled: boolean): ShieldSiteReport | null;
  setLevel(origin: string, level: ShieldLevel): ShieldSiteReport;
  countersForTab(tabId: string): ShieldCounters;
  incrementCounter(tabId: string, category: keyof ShieldCounters): void;
  /** Called by the content preload at document-start (synchronous IPC). */
  cosmeticsForUrl(url: string): { css: string; scriptlets: string[]; hostname: string };
  /** Called by the content preload synchronously for autofill data. */
  autofillForUrl?(url: string): { suggestions: { username: string; password: string }[] } | null;
  lists(): FilterList[];
  setListEnabled(id: string, enabled: boolean): FilterList[];
  updateLists(): Promise<FilterList[]>;
  destroy(): void;
}

export interface PermissionServiceContract {
  list(): PermissionRecord[];
  set(origin: string, permission: string, decision: 'allow' | 'deny' | 'ask'): void;
  clear(origin?: string): void;
  /** Ask the chrome renderer; resolves 'allow'|'deny'. */
  request(tabId: string | null, origin: string, permission: string, details?: string): Promise<boolean>;
  respond(id: string, decision: 'allow' | 'deny', remember: boolean): void;
  check(origin: string, permission: string): 'allow' | 'deny' | 'ask';
  onPending(cb: (req: PermissionRequestPayload) => void): void;
}

export interface BookmarksRepoContract {
  list(): Bookmark[];
  add(input: { url: string; title: string; folder?: string | null; favicon?: string | null }): Bookmark;
  remove(id: string): void;
  update(id: string, patch: Partial<Pick<Bookmark, 'url' | 'title' | 'folder' | 'order' | 'favicon'>>): Bookmark | null;
  reorder(ids: string[]): void;
  findByUrl(url: string): Bookmark | null;
  exportFile(dest?: string): Promise<string | null>;
  importFromHtml(filePath?: string): Promise<ImportSummary>;
  /** Used by sync: replace-all/merge apply */
  replaceAll(records: Bookmark[]): void;
}

export interface HistoryRepoContract {
  add(input: { url: string; title: string; favicon?: string | null; transition?: string }): void;
  updateTitle?(url: string, title: string): void;
  recent(opts?: { limit?: number; offset?: number }): HistoryEntry[];
  search(query: string, limit?: number): HistoryEntry[];
  remove(id: string): void;
  removeRange(start: number, end: number): number;
  clear(): void;
  clearRangeInRange?(start: number, end: number): number;
  all(): HistoryEntry[];
}

export interface DownloadsRepoContract {
  list(): DownloadItem[];
  upsert(item: DownloadItem): void;
  remove(id: string): void;
  /** Remove finished rows only when `keepActive` is true (default). */
  clear(keepActive?: boolean): void;
  get(id: string): DownloadItem | null;
}

export interface ShortcutsRepoContract {
  list(): { id: string; title: string; url: string; icon: string | null }[];
  add(input: { title: string; url: string; icon?: string | null }): { id: string; title: string; url: string; icon: string | null };
  remove(id: string): void;
}

export interface GroupsRepoContract {
  list(): TabGroup[];
  create(name: string, color: string): TabGroup;
  update(groupId: string, patch: Partial<Pick<TabGroup, 'name' | 'color' | 'collapsed'>>): TabGroup | null;
  remove(groupId: string): void;
  get(groupId: string): TabGroup | null;
}

export interface SidebarServiceContract {
  list(): SidebarApp[];
  add(input: { name: string; url: string; icon?: string; notifications?: boolean }): SidebarApp;
  update(id: string, patch: Partial<SidebarApp>): SidebarApp | null;
  remove(id: string): Promise<void>;
  reorder(ids: string[]): void;
  open(id: string, windowId?: string): Promise<void>;
  close(id: string): Promise<void>;
  active(): string | null;
  setActive(appId: string | null, windowId?: string): void;
  onWindowClosed(windowId: string): void;
}

export interface VaultServiceContract {
  init(): Promise<void>;
  status(): VaultStatus;
  initVault(masterPassword: string): Promise<{ recoveryCode: string }>;
  unlock(masterPassword: string): Promise<VaultStatus>;
  lock(): Promise<void>;
  recover(recoveryCode: string, newPassword: string): Promise<void>;
  changePassword(current: string, next: string): Promise<void>;
  entries(): VaultEntrySummary[];
  getEntry(id: string): Promise<VaultEntry | null>;
  addEntry(input: { title: string; username: string; password: string; url?: string; notes?: string; folder?: string }): Promise<VaultEntry>;
  updateEntry(id: string, patch: Partial<Pick<VaultEntry, 'title' | 'username' | 'password' | 'url' | 'notes' | 'folder'>>): Promise<VaultEntry>;
  deleteEntry(id: string): Promise<void>;
  generate(opts: PasswordGeneratorOptions): string;
  findForUrl(url: string): VaultEntrySummary[];
  copyPassword(id: string): Promise<void>;
  copyUsername(id: string): Promise<void>;
  importCsv(csv: string): Promise<ImportSummary>;
  exportCsv(): Promise<string | null>;
  exportBackup(): Promise<string | null>;
  setAutoLock(minutes: number): Promise<void>;
  /** Sync support: encrypted records for a collection (after decrypting with VEK). */
  getVek(): Buffer | null;
  notifySyncApplied(): void;
  onExternalRecordsApplied?(): void;
}

export interface SyncServiceContract {
  init(): Promise<void>;
  status(): SyncStatus;
  account(): Promise<GoogleAccountInfo>;
  connect(windowId?: string): Promise<SyncStatus>;
  disconnect(opts?: { deleteRemote?: boolean }): Promise<SyncStatus>;
  syncNow(): Promise<SyncStatus>;
  configure(opts: { clientId?: string; history?: boolean; openTabs?: boolean; mods?: boolean; intervalMinutes?: number }): Promise<SyncStatus>;
  isConnected(): boolean;
  onLocalChange(collection: 'bookmarks' | 'passwords' | 'settings' | 'history' | 'mods'): void;
  shutdown(): Promise<void>;
}

export interface ModsServiceContract {
  init(): Promise<void>;
  list(): InstalledMod[];
  installFile(filePath?: string, windowId?: string): Promise<ModImportResult | null>;
  installUrl(url: string): Promise<ModImportResult>;
  uninstall(id: string): Promise<void>;
  setEnabled(id: string, enabled: boolean): Promise<void>;
  activate(id: string | null): Promise<void>;
  getManifest(id: string): Promise<ModManifest | null>;
  exportMod(id: string, dest?: string): Promise<string | null>;
  readAsset(modId: string, relativePath: string): Promise<string | null>;
  activeMod(): InstalledMod | null;
}

export interface MediaServiceContract {
  init(): void;
  list(): MediaInfo[];
  update(tabId: string, info: Partial<MediaInfo>): void;
  removeTab(tabId: string): void;
  command(tabId: string, command: MediaCommandPayload): void;
  setSiteMuted(site: string, muted: boolean): void;
  sitePrefs(): Record<string, { muted: boolean }>;
}

export interface MiniPlayerContract {
  init(): void;
  open(tabId: string): Promise<void>;
  close(): Promise<void>;
  isOpen(): boolean;
  activeTabId(): string | null;
  state(): { open: boolean; tabId: string | null; pinned: boolean };
  setBounds(bounds: { x: number; y: number; width: number; height: number }): Promise<void>;
  pin(pinned: boolean): Promise<void>;
  dockToCorner(corner: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'): Promise<void>;
  onTabClosed(tabId: string): void;
  onWindowClosed(windowId: string): void;
}

export interface ControlServiceContract {
  init(): void;
  metrics(): { tabs: { tabId: string; memoryMB: number; cpuPercent: number; url: string; title: string; sleeping: boolean }[]; totalMemoryMB: number; totalCpuPercent: number; processCount: number };
  killTab(tabId: string): Promise<void>;
  memoryInfo(): Promise<{ totalMB: number; freeMB: number; usedPercent: number }>;
  destroy(): void;
}

export interface ImporterContract {
  detect(): Promise<DetectedBrowser[]>;
  run(browserId: string, opts: { passwords: boolean; bookmarks: boolean; history: boolean }): Promise<ImportSummary>;
}

export interface ParsedAddress {
  url: string;
  isSearch: boolean;
}

export type { AddressSuggestion, ClearBrowsingDataOptions, HistoryEntry, ImportSummary, TabState, WebContents };
