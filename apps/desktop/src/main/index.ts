// FeverDream Browser — main process entry point.
//
// Boot order:
//   1. Chromium command-line switches (DoH, feature flags) before app ready
//   2. app.whenReady → DB, settings, services, protocol, sessions, IPC, windows
//   3. Render chrome UI; internal pages load via the feverdream:// protocol
import { app, nativeTheme, session, shell, systemPreferences, Menu, dialog, powerMonitor } from 'electron';
import * as electronModule from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { EventBus } from './events';
import { Db } from './db';
import { SettingsServiceImpl } from './settings';
import { registerInternalScheme, createRendererPaths, installProtocolHandler, ensureProtocolForSession } from './protocol';
import { WindowManager } from './windows';
import { BookmarksRepo } from './bookmarks';
import { HistoryRepo } from './history';
import { DownloadsRepo } from './downloads';
import { ShortcutsRepo } from './shortcuts';
import { GroupsRepo } from './groups';
import { SidebarService } from './sidebar';
import { PermissionService } from './permissions';
import { Importer } from './importer';
import { FaviconCache } from './favicon';
import { ShieldsService } from './shields';
import { ModsService } from './mods';
import { MediaService } from './media';
import { MiniPlayerService } from './miniplayer';
import { ControlService } from './control';
import { VaultServiceImpl } from './vault';
import { SyncServiceImpl } from './sync';
import { DownloadManager } from './downloads-manager';
import { registerIpcHandlers } from './ipc';
import { ExtensionsService } from './extensions';
import { registerContentBridge, AutofillCache } from './content-bridge';
import { configureSessionHardening, wirePermissionPrompts } from './security';
import { createPendingRegistry } from './permissions-pending';
import { APP_ID, APP_NAME, APP_URL, DEFAULT_SETTINGS, INTERNAL_PAGE_URLS } from '../shared/defaults';
import { resolveDohUrl } from '../shared/doh';
import { parseLocalDnsRules, toHostResolverRules } from '../shared/local-dns';
import { IPC } from '../shared/ipc';
import type { AppContext } from './contracts';
import type { EngineInfo, ShieldCounters } from '../shared/types';
import { log } from './logger';

/* ------------------------------------------------------------------------ */
/* single-instance lock + protocol registration                             */
/* ------------------------------------------------------------------------ */

registerInternalScheme();

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

app.setName(APP_NAME);
if (process.platform === 'win32') app.setAppUserModelId(APP_ID);

// User-data dir override for tests/dev/portable profiles.
if (process.env.FEVERDREAM_USER_DATA) {
  app.setPath('userData', process.env.FEVERDREAM_USER_DATA);
}

/* ------------------------------------------------------------------------ */
/* startup                                                                   */
/* ------------------------------------------------------------------------ */

let ctx: AppContext | null = null;
let windows: WindowManager | null = null;
let downloadsManager: DownloadManager | null = null;
let controlService: ControlService | null = null;
let trayCleanup: { fn?: () => void } = {};
let updaterCleanup: { fn?: () => void } = {};

function applyPreReadySwitches(): void {
  // Default to a sensible, modern Chromium feature set. DoH is configured from
  // user settings once loaded (set before app ready when available).
  app.commandLine.appendSwitch('enable-features', 'WebRTCPipeWireCapturer,CanvasOopRasterization');
  if (process.platform === 'linux') {
    app.commandLine.appendSwitch('enable-features', 'UseOzonePlatform');
    app.commandLine.appendSwitch('ozone-platform-hint', 'auto');
  }
  // Disable Chromium's own "default browser" noisy prompt; we manage that UX.
  try {
    app.commandLine.appendSwitch('disable-features', 'HardwareMediaKeyHandling');
  } catch {
    /* ignore */
  }
}

// Read settings early (before app ready) so DoH + theme can be applied.
interface EarlySettings {
  dohEnabled: boolean;
  dohProvider: string;
  dohStrict: boolean;
  localDnsEnabled: boolean;
  localDnsRules: string;
  forceDark: boolean;
  language: string;
}

function readEarlySettings(): EarlySettings {
  const d = DEFAULT_SETTINGS;
  const fallback: EarlySettings = {
    dohEnabled: d.dohEnabled, dohProvider: d.dohProvider, dohStrict: d.dohStrict,
    localDnsEnabled: d.localDnsEnabled, localDnsRules: d.localDnsRules, forceDark: false, language: d.language,
  };
  try {
    const userData = process.env.FEVERDREAM_USER_DATA || app.getPath('userData');
    const file = path.join(userData, 'settings.json');
    if (fs.existsSync(file)) {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<typeof DEFAULT_SETTINGS>;
      return {
        dohEnabled: raw.dohEnabled ?? d.dohEnabled,
        dohProvider: raw.dohProvider ?? d.dohProvider,
        dohStrict: raw.dohStrict === true,
        localDnsEnabled: raw.localDnsEnabled === true,
        localDnsRules: typeof raw.localDnsRules === 'string' ? raw.localDnsRules : '',
        forceDark: raw.forceDark ?? false,
        language: raw.language ?? d.language,
      };
    }
  } catch {
    /* ignore */
  }
  return fallback;
}

// Chromium reads host resolver rules once at startup, so edits apply on relaunch.
function applyLocalDns(settings: EarlySettings): void {
  if (!settings.localDnsEnabled) return;
  const { rules, errors } = parseLocalDnsRules(settings.localDnsRules);
  if (errors.length) log.warn(`local DNS: ${errors.length} invalid rule line(s) skipped`);
  const switchValue = toHostResolverRules(rules);
  if (switchValue) app.commandLine.appendSwitch('host-resolver-rules', switchValue);
}

function applyDoh(settings: { dohEnabled: boolean; dohProvider: string; dohStrict: boolean }): void {
  try {
    if (!settings.dohEnabled) {
      app.configureHostResolver({ secureDnsMode: 'off' });
      return;
    }
    const url = resolveDohUrl(settings.dohProvider);
    if (!url) return;
    app.configureHostResolver({
      secureDnsMode: settings.dohStrict ? 'secure' : 'automatic',
      secureDnsServers: [url],
    });
  } catch (err) {
    log.warn('DoH configure failed', (err as Error).message);
  }
}

// Must be called before app ready.
applyPreReadySwitches();
const early = readEarlySettings();
applyLocalDns(early);
app.whenReady().then(() => applyDoh(early)).catch(() => undefined);

/* ------------------------------------------------------------------------ */
/* smoke test hooks                                                          */
/* ------------------------------------------------------------------------ */

if (process.env.FEVERDREAM_SMOKE === '1') {
  app.on('web-contents-created', (_e, wc) => {
    wc.on('console-message', (details: unknown) => {
      const d = details as { level?: string; message?: string; lineNumber?: number; sourceId?: string };
      if (d.level === 'error' || d.level === 'warning') process.stderr.write(`[renderer:${d.level}] ${d.message} (${d.sourceId}:${d.lineNumber})\n`);
    });
    wc.on('render-process-gone', (_ev, det) => process.stderr.write(`[renderer-gone] ${JSON.stringify(det)}\n`));
    wc.on('did-fail-load', (_ev, code, desc, url, isMainFrame) => process.stderr.write(`[did-fail-load] frame=${isMainFrame} ${code} ${desc} ${url}\n`));
    wc.on('preload-error', (_ev, p, err) => process.stderr.write(`[preload-error] ${p}: ${err?.message ?? err}\n`));
    wc.on('did-finish-load', () => process.stderr.write(`[did-finish-load] ${wc.getURL()}\n`));
  });
}

/* ------------------------------------------------------------------------ */
/* boot                                                                      */
/* ------------------------------------------------------------------------ */

async function boot(): Promise<void> {
  // Castlabs ECS builds install/update the Widevine CDM through components;
  // stock Electron has no such API, so this is a no-op there.
  await prepareEcsComponents();
  const userData = app.getPath('userData');
  fs.mkdirSync(userData, { recursive: true });
  const settingsPath = path.join(userData, 'settings.json');
  const dbPath = path.join(userData, 'feverdream.db');
  const modsDir = path.join(userData, 'mods');
  const shieldsCacheDir = path.join(userData, 'shields');
  // When launched as `electron <project>/dist/main/index.cjs` in dev, app.getAppPath()
  // points at the entry folder (dist/main), not the package root; resolve dist/ relative
  // to this bundle so unpackaged runs and smoke tests find renderer + preloads.
  const distDir = app.isPackaged ? path.join(app.getAppPath(), 'dist') : path.resolve(__dirname, '..');
  const rendererDir = path.join(distDir, 'renderer');
  const assetsDir = path.join(distDir, 'assets');
  const preloadPath = path.join(distDir, 'main', 'chrome.cjs');
  const devServerUrl = process.env.FEVERDREAM_RENDERER_URL || process.env.ELECTRON_RENDERER_URL || null;

  const bus = new EventBus();
  const settings = new SettingsServiceImpl(settingsPath);
  const db = new Db(dbPath);

  // Placeholder context; services fill their slots below.
  const context = {
    bus,
    db,
    settings,
    settingsPath,
  } as unknown as AppContext;

  /* ------------------------------ services ------------------------------ */

  // Services below need ctx.windows / ctx.tabs only when their callbacks fire,
  // so they resolve them lazily through `context` after WindowManager exists.
  context.permissions = new PermissionService(context);
  context.bookmarks = new BookmarksRepo(context, {
    onChanged: () => {
      context.windows?.broadcast(IPC.bookmarksChanged, context.bookmarks.list());
    },
  });
  context.history = new HistoryRepo(context, {
    onChanged: () => {
      context.windows?.broadcast(IPC.historyChanged, null);
    },
  });
  context.downloads = new DownloadsRepo(context, {
    onChanged: () => {
      context.windows?.broadcast(IPC.downloadsChanged, context.downloads.list());
    },
    onUpdated: (item) => {
      context.windows?.broadcast(IPC.downloadsUpdated, item);
    },
  });
  context.shortcuts = new ShortcutsRepo(context);
  context.groups = new GroupsRepo(context, {
    onChanged: (groups) => {
      context.windows?.broadcast(IPC.groupChanged, groups);
    },
  });
  context.sidebar = new SidebarService(context, {
    onOpen: (appId, windowId) => {
      const appItem = context.sidebar.list().find((a) => a.id === appId);
      const wid = windowId ?? context.windows?.getActiveWindowId();
      if (appItem && wid && windows) void windows.showSidebarApp(wid, appId, appItem.url, appItem.partition);
    },
    onClose: (appId) => {
      void appId;
      const wid = context.windows?.getActiveWindowId();
      if (wid) windows?.hideSidebarApp(wid);
    },
    onChanged: (apps) => {
      context.windows?.broadcast(IPC.sidebarAppsChanged, apps);
    },
  });

  const rendererPaths = createRendererPaths(rendererDir, devServerUrl);
  windows = new WindowManager(context, rendererPaths, preloadPath, path.join(userData, 'window-state.json'));
  installProtocolHandler(rendererPaths);
  ensureProtocolForSession(session.fromPartition('persist:feverdream'));

  const autofill = new AutofillCache(context);
  context.shields = new ShieldsService(context, {
    cacheDir: shieldsCacheDir,
    assetsDir,
    onCounters: (tabId, counters) => {
      const tab = context.tabs?.get(tabId);
      if (tab) context.windows?.broadcast(IPC.tabCountersChanged, { tabId, counters }, { windowId: tab.windowId });
    },
    onSiteChanged: (origin, report) => {
      context.windows?.broadcast(IPC.shieldsChanged, { origin, report });
    },
    onListsChanged: (lists) => {
      context.windows?.broadcast(IPC.shieldsListsChanged, lists);
    },
  });
  context.mods = new ModsService(context, {
    modsDir,
    assetsDir,
    onChanged: (mods) => {
      context.windows?.broadcast(IPC.modsChanged, mods);
    },
  });
  context.media = new MediaService(context, {
    onChanged: (items) => {
      context.windows?.broadcast(IPC.mediaChanged, items);
    },
  });
  context.miniPlayer = new MiniPlayerService(context, {
    onChanged: (state) => {
      context.windows?.broadcast(IPC.miniPlayerChanged, state);
      context.bus.emit('miniplayer:changed', state as never);
    },
    detachView: (tabId) => windows?.detachTabView(tabId),
    reattachView: (tabId) => {
      const tab = context.tabs?.get(tabId);
      if (tab) windows?.reattachTabView(tabId, tab.windowId);
    },
  });
  context.control = new ControlService(context, {
    onMetrics: (metrics) => {
      context.windows?.broadcast(IPC.controlMetricsChanged, metrics);
    },
  });
  controlService = context.control as unknown as ControlService;

  context.vault = new VaultServiceImpl(context);
  context.sync = new SyncServiceImpl(context, {
    onCollectionApplied: (collection) => {
      try {
        if (collection === 'bookmarks') context.windows?.broadcast(IPC.bookmarksChanged, context.bookmarks.list());
        if (collection === 'history') context.windows?.broadcast(IPC.historyChanged, null);
        if (collection === 'settings') context.windows?.broadcast(IPC.settingsChanged, context.settings.get(), { includeTabs: true });
        if (collection === 'passwords') context.windows?.broadcast(IPC.vaultChanged, context.vault.status());
        autofill.scheduleRefresh();
      } catch (err) {
        log.warn('sync collection apply hook failed', (err as Error).message);
      }
    },
  });
  context.importer = new Importer(context);
  const faviconCache = new FaviconCache(db);

  for (const k of ['bookmarks', 'history', 'downloads', 'shortcuts', 'groups', 'sidebar', 'permissions', 'shields', 'mods', 'media', 'miniPlayer', 'control', 'vault', 'sync', 'importer']) {
    if (!(context as unknown as Record<string, unknown>)[k]) throw new Error(`service ${k} missing`);
  }

  ctx = context;

  /* --------------------------- init services ---------------------------- */

  await context.permissions.list();
  await context.vault.init();
  await context.shields.init();
  await context.mods.init();
  context.media.init();
  context.miniPlayer.init();
  context.control.init();
  await context.sync.init();
  autofill.scheduleRefresh();

  /* ------------------------------ sessions ------------------------------ */

  const normalSession = session.fromPartition('persist:feverdream');
  const defaultSession = session.defaultSession;
  for (const [ses, kind] of [
    [normalSession, 'normal'],
    [defaultSession, 'normal'],
  ] as const) {
    configureSessionHardening(context, ses, kind);
    context.shields.attachSession(ses, kind);
  }
  // Private windows lazily create `private:<windowId>` partitions when opened;
  // expose the same hardening so WindowManager can wire them on creation.
  (context as unknown as { hardenSession?: (s: Electron.Session) => void }).hardenSession = (s) => {
    configureSessionHardening(context, s, 'private');
    ensureProtocolForSession(s);
  };

  // Chrome extensions live in the persistent browsing session (Electron
  // cannot load extensions into in-memory/private partitions).
  const extensions = new ExtensionsService({
    dir: path.join(userData, 'extensions'),
    getSession: () => normalSession,
    chromeVersion: process.versions.chrome,
    onChanged: (list) => context.windows?.broadcast(IPC.extensionsChanged, list),
  });
  await extensions.init().catch((err) => log.warn('extensions init failed', (err as Error).message));

  // Downloads: attach the tracker to both sessions.
  downloadsManager = new DownloadManager(context);
  downloadsManager.attach(normalSession);
  downloadsManager.attach(defaultSession);
  downloadsManager.reconcileStale();

  // Shield counters: map webRequest webContentsId → tab id → counters.
  (context.shields as unknown as { setCounterHook: (h: (webContentsId: number, category: string) => void) => void }).setCounterHook((webContentsId, category) => {
    try {
      const tabsInternal = context.tabs as unknown as { tabIdForWebContentsId?: (id: number) => string | null };
      const tabId = tabsInternal.tabIdForWebContentsId?.(webContentsId);
      if (!tabId) return;
      context.shields.incrementCounter(tabId, category as keyof ShieldCounters);
      // Mirror the shields service tally onto the Tab so tab.blockedCount and
      // the tabs service' counter-change broadcast stay in sync with the panel.
      context.tabs.incrementTabCounter(tabId, category as keyof ShieldCounters);
    } catch (err) {
      log.debug('counter hook failed', (err as Error).message);
    }
  });

  // Permission prompts: broadcast the pending request to the owning window's
  // chrome UI and resolve when the user answers (or after a timeout).
  const pending = createPendingRegistry();
  context.permissions.request = async (tabId, origin, permission, details) => {
    const payload = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      tabId,
      origin,
      permission,
      details,
    };
    const tab = tabId ? context.tabs.get(tabId) : null;
    const wid = tab?.windowId ?? context.windows.getActiveWindowId() ?? undefined;
    context.windows.broadcast(IPC.permissionsPending, payload, { windowId: wid });
    return pending.request(payload.id, 120_000, (decision) => context.permissions.set(origin, permission, decision));
  };
  context.permissions.respond = (id: string, decision: 'allow' | 'deny', remember: boolean) => pending.respond(id, decision, remember);

  /* ---------------------------- content bridge -------------------------- */

  registerContentBridge(context, windows, autofill);
  wirePermissionPrompts(context);

  // Tab activation should refresh autofill suggestions for the active domain.
  context.bus.on('tab:activated', ({ tabId }) => {
    void tabId;
  });

  // Lock vault when the system sleeps or locks.
  try {
    powerMonitor.on('lock-screen', () => void context.vault.lock());
    powerMonitor.on('suspend', () => void context.vault.lock());
  } catch {
    /* ignore */
  }

  /* ------------------------------- IPC ---------------------------------- */

  registerIpcHandlers({
    ctx: context,
    windows,
    downloads: downloadsManager,
    preloadPath,
    getEngineInfo: () => engineInfo(),
    checkForUpdates: async () => {
      try {
        const { autoUpdater } = await import('electron-updater');
        autoUpdater.autoDownload = true;
        autoUpdater.autoInstallOnAppQuit = true;
        autoUpdater.on('update-available', (info) => context.windows.broadcast(IPC.appUpdateStatus, { status: 'available', version: info.version }));
        autoUpdater.on('download-progress', (p) => context.windows.broadcast(IPC.appUpdateStatus, { status: 'downloading', progress: p.percent }));
        autoUpdater.on('update-downloaded', (info) => context.windows.broadcast(IPC.appUpdateStatus, { status: 'downloaded', version: info.version }));
        autoUpdater.on('error', (err) => context.windows.broadcast(IPC.appUpdateStatus, { status: 'error', error: err.message }));
        await autoUpdater.checkForUpdates();
      } catch (err) {
        log.warn('update check failed', (err as Error).message);
        context.windows.broadcast(IPC.appUpdateStatus, { status: 'error', error: (err as Error).message });
      }
    },
    installUpdate: () => {
      void import('electron-updater').then(({ autoUpdater }) => autoUpdater.quitAndInstall());
    },
    appQuit: () => {
      windows?.setQuitting(true);
      windows?.saveSession();
      app.quit();
    },
    extensions,
    extensionSession: () => normalSession,
    appRelaunch: () => {
      windows?.setQuitting(true);
      windows?.saveSession();
      app.relaunch();
      app.quit();
    },
    appReload: () => {
      for (const w of context.windows.list()) context.windows.getWebContents(w.id)?.reload();
    },
  });

  /* ------------------------- main-process events ------------------------ */

  // Re-broadcast vault state changes to the UI.
  context.bus.on('vault:changed', () => {
    if (windows) windows.broadcast(IPC.vaultChanged, context.vault.status());
  });
  context.bus.on('vault:locked', () => {
    if (windows) windows.broadcast(IPC.vaultLocked, null);
  });
  context.bus.on('vault:unlocked', () => autofill.scheduleRefresh());

  // Media hub -> mini player: nothing special; the mini player reuses the
  // tab's WebContentsView in a floating BaseWindow.

  // Sync status changes.
  context.bus.on('sync:changed', () => {
    if (windows) windows.broadcast(IPC.syncChanged, context.sync.status());
  });

  // Settings changes that affect the shell.
  settings.subscribe((next, previous) => {
    if (next.sidebarVisible !== previous.sidebarVisible || next.showBookmarksBar !== previous.showBookmarksBar || next.density !== previous.density || next.tabLayout !== previous.tabLayout) {
      for (const w of context.windows.list()) context.windows.applyLayout(w.id);
    }
    if (next.dohEnabled !== previous.dohEnabled || next.dohProvider !== previous.dohProvider || next.dohStrict !== previous.dohStrict) {
      applyDoh(next);
    }
  });

  /* ----------------------------- app menu ------------------------------- */

  setupApplicationMenu(context);

  /* ------------------------- default browser --------------------------- */

  if (process.platform === 'darwin' || process.platform === 'win32') {
    try {
      app.setAsDefaultProtocolClient('feverdream');
    } catch {
      /* ignore */
    }
  }

  /* ------------------- restore or open first window -------------------- */

  const firstWindow = await windows.restoreSession();
  if (!firstWindow) {
    await windows.create({});
  }

  nativeTheme.on('updated', () => {
    if (windows && context.settings.get().forceDark) nativeTheme.themeSource = 'dark';
  });
  if (context.settings.get().forceDark) nativeTheme.themeSource = 'dark';

  log.info(`${APP_NAME} ${app.getVersion()} ready on ${process.platform}/${process.arch} (Electron ${process.versions.electron}, Chromium ${process.versions.chrome})`);
  if (process.env.FEVERDREAM_SMOKE === '1') {
    setTimeout(() => console.log('[smoke] ready'), Number(process.env.FEVERDREAM_SMOKE_DELAY_MS || 2000));
  }

}

/* ------------------------------------------------------------------------ */
/* engine info                                                               */
/* ------------------------------------------------------------------------ */

function engineInfo(): EngineInfo {
  let drmAvailable = false;
  try {
    // Castlabs ECS exposes `components.WIDEVINE_CDM_ID` + `components.status()`.
    // Stock Electron has no components API (or an empty status), so absent
    // entries simply mean Widevine is unavailable.
    const components = (electronModule as unknown as { components?: EcsComponents }).components;
    if (components?.status) {
      const status = components.status();
      const wv = status?.[components.WIDEVINE_CDM_ID];
      drmAvailable = !!wv && !!(wv.version ?? wv.installedVersion);
    }
    if (!drmAvailable) {
      const wv = path.join(process.resourcesPath ?? '', 'WidevineCdm');
      drmAvailable = fs.existsSync(wv) || !!process.env.FEVERDREAM_WIDEVINE;
    }
  } catch {
    drmAvailable = false;
  }
  return {
    appVersion: app.getVersion(),
    electron: process.versions.electron ?? '',
    chrome: process.versions.chrome ?? '',
    node: process.versions.node ?? '',
    v8: process.versions.v8 ?? '',
    platform: process.platform,
    arch: process.arch,
    osVersion: `${os.type()} ${os.release()}`,
    drmAvailable,
    userDataPath: app.getPath('userData'),
  };
}

interface EcsComponents {
  WIDEVINE_CDM_ID: string;
  status(): Record<string, { status?: string; version?: string | null; installedVersion?: string | null } | undefined>;
  whenReady(required?: string[]): Promise<unknown>;
}

/** Ensures the Widevine CDM is installed when running on a Castlabs ECS build. */
async function prepareEcsComponents(): Promise<void> {
  const components = (electronModule as unknown as { components?: EcsComponents }).components;
  if (!components?.whenReady) return;
  try {
    // Never block startup indefinitely if the CDM host is unreachable.
    const ready = await Promise.race([
      components.whenReady(),
      new Promise((resolve) => setTimeout(resolve, 15_000)),
    ]);
    void ready;
    const status = components.status?.();
    const wv = status?.[components.WIDEVINE_CDM_ID];
    log.info(`ECS components ready (Widevine ${wv?.version ?? wv?.installedVersion ?? 'unavailable'})`);
  } catch (err) {
    log.warn('ECS components preparation failed (continuing without DRM)', (err as Error).message);
  }
}

/* ------------------------------------------------------------------------ */
/* application menu (macOS + Windows/Linux)                                  */
/* ------------------------------------------------------------------------ */

function setupApplicationMenu(context: AppContext): void {
  const send = (cmd: string, payload?: Record<string, unknown>) => {
    const wid = context.windows.getActiveWindowId();
    if (!wid) return;
    context.windows.broadcast(IPC.uiCommand, { cmd, ...payload }, { windowId: wid });
  };
  const activeTabId = () => {
    const wid = context.windows.getActiveWindowId();
    if (!wid) return undefined;
    return (context.tabs as unknown as { getActiveTabId: (w: string) => string | null }).getActiveTabId(wid) ?? undefined;
  };
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(process.platform === 'darwin'
      ? [
          {
            label: APP_NAME,
            submenu: [
              { role: 'about' as const },
              { type: 'separator' as const },
              { label: 'Settings…', accelerator: 'Cmd+,', click: () => send('navigate', { url: 'feverdream://settings' }) },
              { type: 'separator' as const },
              { role: 'services' as const },
              { type: 'separator' as const },
              { role: 'hide' as const },
              { role: 'hideOthers' as const },
              { role: 'unhide' as const },
              { type: 'separator' as const },
              { role: 'quit' as const },
            ],
          },
        ]
      : []),
    {
      label: 'File',
      submenu: [
        { label: 'New Tab', accelerator: 'CmdOrCtrl+T', click: () => send('new-tab') },
        { label: 'New Window', accelerator: 'CmdOrCtrl+N', click: () => void context.windows.create({}) },
        { label: 'New Private Window', accelerator: 'CmdOrCtrl+Shift+N', click: () => void context.windows.create({ private: true }) },
        { type: 'separator' },
        { label: 'Open Location…', accelerator: 'CmdOrCtrl+L', click: () => send('focus-address') },
        { type: 'separator' },
        { label: 'Close Tab', accelerator: 'CmdOrCtrl+W', click: () => { const t = activeTabId(); if (t) void context.tabs.close(t); else void context.windows.close(); } },
        { label: 'Reopen Closed Tab', accelerator: 'CmdOrCtrl+Shift+T', click: () => context.tabs.reopenClosed() },
        { label: 'Close Window', accelerator: 'CmdOrCtrl+Shift+W', click: () => void context.windows.close() },
        ...(process.platform === 'darwin' ? [] : [{ type: 'separator' as const }, { role: 'quit' as const }]),
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { label: 'Reload', accelerator: 'CmdOrCtrl+R', click: () => { const t = activeTabId(); if (t) void context.tabs.reload(t); } },
        { label: 'Force Reload', accelerator: 'CmdOrCtrl+Shift+R', click: () => { const t = activeTabId(); if (t) void context.tabs.reload(t, true); } },
        { type: 'separator' },
        { label: 'Find in Page…', accelerator: 'CmdOrCtrl+F', click: () => send('find-open') },
        { label: 'Toggle Tab Rail', accelerator: 'CmdOrCtrl+Shift+B', click: () => { const s = context.settings.get(); void context.settings.set({ sidebarVisible: !s.sidebarVisible }); } },
        { label: 'Toggle DevTools', accelerator: 'CmdOrCtrl+Alt+I', click: () => { const t = activeTabId(); if (t) void context.tabs.toggleDevTools(t); } },
        { label: 'Toggle Chrome DevTools', accelerator: 'CmdOrCtrl+Shift+Alt+I', click: () => context.windows.openChromeDevTools() },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'History',
      submenu: [
        { label: 'Back', accelerator: 'Alt+Left', click: () => { const t = activeTabId(); if (t) void context.tabs.goBack(t); } },
        { label: 'Forward', accelerator: 'Alt+Right', click: () => { const t = activeTabId(); if (t) void context.tabs.goForward(t); } },
        { type: 'separator' },
        { label: 'Show History', accelerator: 'CmdOrCtrl+Y', click: () => send('navigate', { url: 'feverdream://history' }) },
        { label: 'Show Downloads', accelerator: 'CmdOrCtrl+Shift+J', click: () => send('navigate', { url: 'feverdream://downloads' }) },
        { label: 'Show Bookmarks', accelerator: 'CmdOrCtrl+Shift+O', click: () => send('navigate', { url: 'feverdream://bookmarks' }) },
      ],
    },
    {
      label: 'Bookmarks',
      submenu: [
        { label: 'Bookmark This Page', accelerator: 'CmdOrCtrl+D', click: () => { const t = activeTabId(); if (t) void context.windows.getWebContents(context.windows.getActiveWindowId() ?? '')?.send(IPC.uiCommand, { cmd: 'bookmark-page', tabId: t }); } },
        { label: 'Manage Bookmarks', click: () => send('navigate', { url: 'feverdream://bookmarks' }) },
      ],
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        ...(process.platform === 'darwin' ? [{ type: 'separator' as const }, { role: 'front' as const }] : []),
      ],
    },
    {
      label: 'Help',
      submenu: [
        { label: 'FeverDream Help', click: () => void shell.openExternal(APP_URL) },
        { label: 'Privacy & Data', click: () => send('navigate', { url: 'feverdream://privacy' }) },
        { label: 'Keyboard Shortcuts', click: () => send('navigate', { url: 'feverdream://shortcuts' }) },
        { type: 'separator' },
        { label: 'About FeverDream', click: () => send('navigate', { url: 'feverdream://about' }) },
      ],
    },
  ];
  // In-page shortcuts for non-menu actions (tab cycling etc.) arrive through
  // webContents before-input-event or the chrome renderer's keydown handler.
  try {
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  } catch (err) {
    log.warn('menu setup failed', (err as Error).message);
  }
}

/* ------------------------------------------------------------------------ */
/* lifecycle                                                                 */
/* ------------------------------------------------------------------------ */

app.on('second-instance', (_event, argv) => {
  // Focus the existing window; open any URL argument passed by the OS.
  const wid = windows?.getActiveWindowId();
  if (wid) void windows?.focus(wid);
  const urlArg = argv.find((a) => /^https?:\/\//i.test(a) || /^feverdream:\/\//i.test(a));
  if (urlArg && windows) {
    const target = windows.getActiveWindowId();
    if (target) {
      const activeId = (ctx?.tabs as unknown as { getActiveTabId?: (w: string) => string | null })?.getActiveTabId?.(target);
      if (activeId && ctx) void ctx.tabs.create(target, { url: urlArg, active: true });
    }
  }
});

// macOS: reopen window when dock icon clicked.
app.on('activate', () => {
  if (windows && !windows.hasWindows()) {
    void windows.create({});
  }
});

// Opening URLs from the OS / protocol links.
app.on('open-url', (event, url) => {
  event.preventDefault();
  if (!windows || !ctx) return;
  const wid = windows.getActiveWindowId();
  if (url.startsWith('feverdream://')) {
    if (wid) void ctx.tabs.create(wid, { url, active: true });
    return;
  }
  if (/^https?:\/\//i.test(url)) {
    if (wid) void ctx.tabs.create(wid, { url, active: true });
    else void windows.create({ url });
  }
});

app.on('before-quit', () => {
  try {
    windows?.setQuitting(true);
    windows?.saveSession();
    void (ctx?.sync as unknown as { shutdown?: () => Promise<void> } | undefined)?.shutdown?.();
    void ctx?.vault?.lock?.();
    (ctx?.shields as unknown as { destroy?: () => void } | undefined)?.destroy?.();
    controlService?.destroy?.();
    trayCleanup.fn?.();
    updaterCleanup.fn?.();
  } catch (err) {
    log.warn('shutdown cleanup error', (err as Error).message);
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.whenReady().then(boot).catch((err) => {
  log.error('fatal boot error', err);
  dialog.showErrorBox('FeverDream failed to start', String((err as Error)?.stack ?? err));
  app.quit();
});
