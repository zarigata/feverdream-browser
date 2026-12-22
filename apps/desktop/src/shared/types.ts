// Shared domain types used by the main process, preload bridges and renderer.
// Keep this file dependency-free: it is imported from every process.

export type ShieldLevel = 'off' | 'standard' | 'aggressive';

export interface TabState {
  id: string;
  url: string;
  title: string;
  favicon: string | null;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  isActive: boolean;
  isPinned: boolean;
  isMuted: boolean;
  isAudible: boolean;
  isSleeping: boolean;
  isPrivate: boolean;
  windowId: string;
  groupId: string | null;
  zoomFactor: number;
  blockedCount: number;
  security: 'secure' | 'insecure' | 'internal' | 'unknown';
  createdAt: number;
}

export interface WindowState {
  id: string;
  isPrivate: boolean;
  isFocused: boolean;
  maximized: boolean;
  fullscreen: boolean;
  bounds: { x: number; y: number; width: number; height: number };
}

export interface TabGroup {
  id: string;
  name: string;
  color: string;
  collapsed: boolean;
}

export interface Bookmark {
  id: string;
  url: string;
  title: string;
  favicon: string | null;
  folder: string | null;
  order: number;
  createdAt: number;
  updatedAt: number;
}

export interface HistoryEntry {
  id: string;
  url: string;
  title: string;
  favicon: string | null;
  visitedAt: number;
  visitCount: number;
  transition?: string;
}

export interface DownloadItem {
  id: string;
  url: string;
  filename: string;
  savePath: string;
  totalBytes: number;
  receivedBytes: number;
  state: 'progressing' | 'completed' | 'cancelled' | 'interrupted' | 'paused';
  paused: boolean;
  startTime: number;
  endTime?: number;
  mimeType: string;
  danger?: boolean;
}

export interface ShieldCounters {
  ads: number;
  trackers: number;
  scripts: number;
  fingerprints: number;
  httpsUpgrades: number;
  total: number;
}

export interface ShieldSiteSettings {
  enabled: boolean;
  level: ShieldLevel;
  blockScripts?: boolean;
  blockTrackers?: boolean;
  blockFingerprinting?: boolean;
  httpsUpgrade?: boolean;
  referrerTrimming?: boolean;
  allowlist: boolean;
}

export interface FilterList {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  sha256?: string;
  lastUpdated?: number;
  ruleCount?: number;
  default: boolean;
}

export interface PermissionRecord {
  origin: string;
  permission: string;
  decision: 'allow' | 'deny';
  updatedAt: number;
}

export interface SidebarApp {
  id: string;
  name: string;
  url: string;
  icon: string | null;
  partition: string;
  enabled: boolean;
  order: number;
  badge?: number;
  notifications: boolean;
  pinned?: boolean;
}

export interface MediaInfo {
  tabId: string;
  title: string;
  artist: string | null;
  album: string | null;
  artwork: string | null;
  playing: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  url: string;
  site: string;
  isVideo: boolean;
  hasNext: boolean;
  hasPrev: boolean;
}

export interface ModSoundSet {
  click?: string;
  tabOpen?: string;
  tabClose?: string;
  navigate?: string;
  download?: string;
  error?: string;
  toggle?: string;
  keyPress?: string;
  startup?: string;
}

export interface ModManifest {
  id: string;
  name: string;
  version: string;
  author: string;
  description?: string;
  schemaVersion: 1;
  theme?: Record<string, string>;
  wallpaper?: string;
  font?: string;
  icons?: Record<string, string>;
  cursor?: string;
  sounds?: ModSoundSet;
  music?: string;
  splash?: string;
  speedDialLayout?: 'grid' | 'list' | 'large';
}

export interface InstalledExtension {
  /** Directory id: Web Store id or `local-<slug>`. */
  id: string;
  name: string;
  version: string;
  description: string;
  enabled: boolean;
  source: 'webstore' | 'file' | 'folder';
  installedAt: number;
  hasPopup: boolean;
  icon: string | null;
  running: boolean;
  error: string | null;
}

export type ExtensionInstallResult = { ok: true; extension: InstalledExtension } | { ok: false; error: string };

export interface InstalledMod {
  manifest: ModManifest;
  dir: string;
  enabled: boolean;
  installedAt: number;
  source: 'builtin' | 'file' | 'url';
  sizeBytes: number;
}

export interface VaultStatus {
  initialized: boolean;
  locked: boolean;
  unlocked: boolean;
  entryCount: number;
  hasRecovery: boolean;
  autoLockMinutes: number;
  keychainAvailable: boolean;
  lastUnlockError: string | null;
}

export interface VaultEntry {
  id: string;
  title: string;
  username: string;
  password: string;
  url: string;
  notes?: string;
  totpSecret?: string;
  folder?: string;
  createdAt: number;
  updatedAt: number;
  version: number;
}

export interface VaultEntrySummary {
  id: string;
  title: string;
  username: string;
  url: string;
  folder?: string;
  updatedAt: number;
  version: number;
  hasPassword: boolean;
}

export interface SyncStatus {
  configured: boolean;
  connected: boolean;
  accountEmail: string | null;
  lastSyncAt: number | null;
  lastError: string | null;
  syncing: boolean;
  pendingChanges: number;
  deviceId: string;
}

export interface GoogleAccountInfo {
  email: string | null;
  name: string | null;
  picture: string | null;
}

export interface ClearBrowsingDataOptions {
  cache: boolean;
  cookies: boolean;
  history: boolean;
  downloads: boolean;
  sessions: boolean;
  siteData: boolean;
}

export interface SearchEngineOption {
  id: string;
  name: string;
  searchUrl: string;
  suggestUrl?: string;
  homeUrl?: string;
}

export type StartupMode = 'newtab' | 'restore' | 'continue' | 'homepage';

export interface Settings {
  // Appearance / customization
  themeId: string;
  accentColor: string;
  customCss: string;
  density: 'compact' | 'comfortable' | 'spacious';
  tabLayout: 'horizontal' | 'vertical' | 'compact';
  showBookmarksBar: boolean;
  sidebarVisible: boolean;
  sidebarWidth: number;
  activeModId: string | null;
  soundsEnabled: boolean;
  soundVolume: number;
  keyboardSounds: boolean;
  backgroundMusic: boolean;
  backgroundMusicVolume: number;
  // Search / startup
  searchEngineId: string;
  customSearchUrl: string;
  homepage: string;
  startupMode: StartupMode;
  newTabUrl: string;
  // Privacy / shields
  defaultShieldLevel: ShieldLevel;
  httpsFirst: boolean;
  dohEnabled: boolean;
  dohProvider: string;
  /** DoH only: never fall back to the system (ISP) resolver. */
  dohStrict: boolean;
  /** Built-in hosts rules (see shared/local-dns.ts); applied at launch. */
  localDnsEnabled: boolean;
  localDnsRules: string;
  blockThirdPartyCookies: boolean;
  referrerTrimming: boolean;
  fingerprintNoise: boolean;
  askBeforePermissions: boolean;
  sendDnt: boolean;
  // Performance
  autoSleepMinutes: number;
  lowMemoryMode: boolean;
  backgroundThrottling: boolean;
  // Downloads
  askDownloadLocation: boolean;
  downloadDir: string;
  openDownloadsAutomatically: boolean;
  // Sync
  syncEnabled: boolean;
  syncHistory: boolean;
  syncOpenTabs: boolean;
  syncMods: boolean;
  syncIntervalMinutes: number;
  // Vault
  vaultAutoLockMinutes: number;
  // Session hygiene
  clearCacheOnExit: boolean;
  clearHistoryOnExit: boolean;
  // Misc
  spellcheck: boolean;
  language: string;
  forceDark: boolean;
}

export interface EngineInfo {
  appVersion: string;
  electron: string;
  chrome: string;
  node: string;
  v8: string;
  platform: string;
  arch: string;
  osVersion: string;
  drmAvailable: boolean;
  userDataPath: string;
}

export interface ShieldSiteReport {
  origin: string;
  level: ShieldLevel;
  enabled: boolean;
  blockedCount: number;
  settings: ShieldSiteSettings;
}

export interface NewTabShortcut {
  id: string;
  title: string;
  url: string;
  icon: string | null;
}

export interface AppNotification {
  id: string;
  level: 'info' | 'success' | 'warning' | 'error';
  title: string;
  message?: string;
  createdAt: number;
}

export interface UpdateStatus {
  status: 'idle' | 'checking' | 'available' | 'downloading' | 'downloaded' | 'not-available' | 'error';
  version?: string;
  progress?: number;
  error?: string;
}

export interface ImportSummary {
  passwords: number;
  bookmarks: number;
  history: number;
  settings: number;
  skipped: number;
  errors: string[];
}

export interface PasswordGeneratorOptions {
  length: number;
  uppercase: boolean;
  lowercase: boolean;
  numbers: boolean;
  symbols: boolean;
  passphrase: boolean;
  words: number;
  separator: string;
}
