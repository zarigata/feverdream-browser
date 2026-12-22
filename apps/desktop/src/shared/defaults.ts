import type { FilterList, ModManifest, SearchEngineOption, Settings, SidebarApp } from './types';

export const APP_NAME = 'FeverDream';
export const APP_ID = 'dev.feverdream.browser';
export const APP_PROTOCOL = 'feverdream';
export const APP_URL = 'https://www.feverdream.dev';
export const APP_DOCS_URL = 'https://www.feverdream.dev/docs';
export const APP_PRIVACY_URL = 'https://www.feverdream.dev/privacy';
export const APP_TERMS_URL = 'https://www.feverdream.dev/terms';
export const APP_SECURITY_URL = 'https://www.feverdream.dev/security';
export const APP_RELEASES_URL = 'https://dl.feverdream.dev/releases';
export const APP_MODS_GALLERY_URL = 'https://www.feverdream.dev/mods/gallery.json';
export const DEFAULT_UPDATE_URL = 'https://dl.feverdream.dev/releases';

export const INTERNAL_PAGE_URLS = {
  newtab: 'feverdream://newtab',
  settings: 'feverdream://settings',
  history: 'feverdream://history',
  bookmarks: 'feverdream://bookmarks',
  downloads: 'feverdream://downloads',
  passwords: 'feverdream://passwords',
  mods: 'feverdream://mods',
  performance: 'feverdream://performance',
  about: 'feverdream://about',
  privacy: 'feverdream://privacy',
  shortcuts: 'feverdream://shortcuts',
  import: 'feverdream://import',
  licenses: 'feverdream://licenses',
  error: 'feverdream://error',
} as const;

export const DEFAULT_SEARCH_ENGINES: SearchEngineOption[] = [
  {
    id: 'feverdream',
    name: 'FeverDream Search',
    searchUrl: 'https://www.feverdream.dev/search?q={query}',
    suggestUrl: 'https://www.feverdream.dev/search/suggest?q={query}',
    homeUrl: 'https://www.feverdream.dev',
  },
  {
    id: 'google',
    name: 'Google',
    searchUrl: 'https://www.google.com/search?q={query}',
    suggestUrl: 'https://suggestqueries.google.com/complete/search?client=firefox&q={query}',
    homeUrl: 'https://www.google.com',
  },
  {
    id: 'duckduckgo',
    name: 'DuckDuckGo',
    searchUrl: 'https://duckduckgo.com/?q={query}',
    suggestUrl: 'https://duckduckgo.com/ac/?q={query}',
    homeUrl: 'https://duckduckgo.com',
  },
  {
    id: 'brave',
    name: 'Brave Search',
    searchUrl: 'https://search.brave.com/search?q={query}',
    homeUrl: 'https://search.brave.com',
  },
  {
    id: 'bing',
    name: 'Bing',
    searchUrl: 'https://www.bing.com/search?q={query}',
    homeUrl: 'https://www.bing.com',
  },
  {
    id: 'startpage',
    name: 'Startpage',
    searchUrl: 'https://www.startpage.com/sp/search?query={query}',
    homeUrl: 'https://www.startpage.com',
  },
];

export const DEFAULT_SETTINGS: Settings = {
  themeId: 'midnight-studio',
  accentColor: '',
  customCss: '',
  density: 'comfortable',
  tabLayout: 'horizontal',
  showBookmarksBar: true,
  sidebarVisible: true,
  sidebarWidth: 56,
  activeModId: null,
  soundsEnabled: true,
  soundVolume: 0.5,
  keyboardSounds: false,
  backgroundMusic: false,
  backgroundMusicVolume: 0.25,
  searchEngineId: 'feverdream',
  customSearchUrl: '',
  homepage: 'feverdream://newtab',
  startupMode: 'restore',
  newTabUrl: 'feverdream://newtab',
  defaultShieldLevel: 'standard',
  httpsFirst: true,
  dohEnabled: true,
  dohProvider: 'https://cloudflare-dns.com/dns-query',
  dohStrict: false,
  localDnsEnabled: false,
  localDnsRules: '',
  blockThirdPartyCookies: true,
  referrerTrimming: true,
  fingerprintNoise: false,
  askBeforePermissions: true,
  sendDnt: true,
  autoSleepMinutes: 30,
  lowMemoryMode: false,
  backgroundThrottling: true,
  askDownloadLocation: false,
  downloadDir: '',
  openDownloadsAutomatically: false,
  syncEnabled: false,
  syncHistory: false,
  syncOpenTabs: false,
  syncMods: true,
  syncIntervalMinutes: 5,
  vaultAutoLockMinutes: 10,
  clearCacheOnExit: false,
  clearHistoryOnExit: false,
  spellcheck: true,
  language: 'en-US',
  forceDark: false,
};

export const DEFAULT_FILTER_LISTS: FilterList[] = [
  {
    id: 'easylist',
    name: 'EasyList',
    url: 'https://easylist.to/easylist/easylist.txt',
    enabled: true,
    sha256: 'c8f1b7e27a4b7bd5f6e1c9c2a5c5e9b3d1dd5d3a7f9b5f0a5c1b9f0a6e2d7a1b',
    default: true,
  },
  {
    id: 'easyprivacy',
    name: 'EasyPrivacy',
    url: 'https://easylist.to/easylist/easyprivacy.txt',
    enabled: true,
    default: true,
  },
  {
    id: 'peter-lowe',
    name: 'Peter Lowe’s Ad and tracking server list',
    url: 'https://pgl.yoyo.org/adservers/serverlist.php?hostformat=adblockplus&showintro=0&mimetype=plaintext',
    enabled: true,
    default: true,
  },
  {
    id: 'ublock-badware',
    name: 'uBlock Origin Badware risks',
    url: 'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/badware.txt',
    enabled: true,
    default: true,
  },
  {
    id: 'ublock-filters',
    name: 'uBlock Origin filters',
    url: 'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/filters.txt',
    enabled: false,
    default: true,
  },
  {
    id: 'urlhaus',
    name: 'URLhaus Malicious URL Blocklist',
    url: 'https://malware-filter.gitlab.io/urlhaus-filter/urlhaus-filter-online.txt',
    enabled: false,
    default: true,
  },
];

export const DEFAULT_SIDEBAR_APPS: SidebarApp[] = [
  { id: 'youtube', name: 'YouTube', url: 'https://www.youtube.com', icon: 'youtube', partition: 'persist:sidebar:youtube', enabled: true, order: 0, notifications: false, pinned: true },
  { id: 'youtube-music', name: 'YouTube Music', url: 'https://music.youtube.com', icon: 'music', partition: 'persist:sidebar:youtube-music', enabled: false, order: 1, notifications: false },
  { id: 'whatsapp', name: 'WhatsApp', url: 'https://web.whatsapp.com', icon: 'message-circle', partition: 'persist:sidebar:whatsapp', enabled: true, order: 2, notifications: true },
  { id: 'discord', name: 'Discord', url: 'https://discord.com/app', icon: 'gamepad-2', partition: 'persist:sidebar:discord', enabled: false, order: 3, notifications: true },
  { id: 'gmail', name: 'Gmail', url: 'https://mail.google.com', icon: 'mail', partition: 'persist:sidebar:gmail', enabled: false, order: 4, notifications: false },
  { id: 'gcal', name: 'Google Calendar', url: 'https://calendar.google.com', icon: 'calendar', partition: 'persist:sidebar:gcal', enabled: false, order: 5, notifications: false },
  { id: 'gdrive', name: 'Google Drive', url: 'https://drive.google.com', icon: 'hard-drive', partition: 'persist:sidebar:gdrive', enabled: false, order: 6, notifications: false },
  { id: 'chatgpt', name: 'ChatGPT', url: 'https://chatgpt.com', icon: 'sparkles', partition: 'persist:sidebar:chatgpt', enabled: false, order: 7, notifications: false },
];

export const BUILTIN_MODS: ModManifest[] = [
  {
    id: 'feverdream-default',
    name: 'FeverDream Midnight',
    version: '1.0.0',
    author: 'FeverDream',
    description: 'The default FeverDream look: dark glass, neon rose accents, crisp sounds.',
    schemaVersion: 1,
    theme: {},
    speedDialLayout: 'grid',
  },
  {
    id: 'gx-neon',
    name: 'Neon Rift',
    version: '1.0.0',
    author: 'FeverDream',
    description: 'Opera GX-inspired neon palette with punchy UI sounds.',
    schemaVersion: 1,
    theme: {},
    speedDialLayout: 'large',
  },
  {
    id: 'paper-light',
    name: 'Paper Light',
    version: '1.0.0',
    author: 'FeverDream',
    description: 'Calm, high-contrast light theme for daytime browsing.',
    schemaVersion: 1,
    theme: {},
    speedDialLayout: 'list',
  },
];

export const DEFAULT_NEW_TAB_SHORTCUTS: { title: string; url: string; icon: string }[] = [
  { title: 'YouTube', url: 'https://www.youtube.com', icon: 'youtube' },
  { title: 'Gmail', url: 'https://mail.google.com', icon: 'mail' },
  { title: 'Google Drive', url: 'https://drive.google.com', icon: 'hard-drive' },
  { title: 'GitHub', url: 'https://github.com', icon: 'github' },
  { title: 'FeverDream', url: 'https://www.feverdream.dev', icon: 'sparkles' },
];

export const GOOGLE_OAUTH_SCOPES = [
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/drive.appdata',
].join(' ');

export const GOOGLE_OAUTH_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const GOOGLE_OAUTH_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
export const GOOGLE_DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
export const GOOGLE_DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
export const DRIVE_APPDATA_SPACE = 'appDataFolder';
