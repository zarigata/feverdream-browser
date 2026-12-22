// IPC handlers: every invoke channel exposed through preload/chrome.ts is
// implemented here against the service contracts. Handlers validate the
// sender (only our own chrome/rail/internal documents or a tab's internal
// page may call privileged channels).
import { BrowserWindow, app, clipboard, dialog, ipcMain, shell, type IpcMainInvokeEvent, type WebContents } from 'electron';
import { isTrustedSenderUrl } from './ipc-trust';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { IPC } from '../shared/ipc';
import type {
  AddressSuggestion,
  DetectedBrowser,
  FoundInPageResult,
  ModImportResult,
  PermissionRequestPayload,
  UiCommand,
} from '../shared/ipc';
import type { ClearBrowsingDataOptions, ImportSummary, PasswordGeneratorOptions } from '../shared/types';
import type {
  AppNotification,
  EngineInfo,
  FilterList,
  GoogleAccountInfo,
  InstalledMod,
  MediaInfo,
  ModManifest,
  NewTabShortcut,
  PasswordGeneratorOptions as PwGenOptions,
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
  UpdateStatus,
  VaultEntry,
  VaultEntrySummary,
  VaultStatus,
  WindowState,
} from '../shared/types';
import { APP_NAME, APP_URL, APP_DOCS_URL, APP_PRIVACY_URL, APP_TERMS_URL, APP_SECURITY_URL, BUILTIN_MODS, DEFAULT_SETTINGS, INTERNAL_PAGE_URLS } from '../shared/defaults';
import { resolveAddress, urlOrigin } from '../shared/url';
import type { AppContext } from './contracts';
import type { WindowManager } from './windows';
import type { DownloadManager } from './downloads-manager';
import { buildSuggestions } from './search';
import type { ExtensionsService } from './extensions';
import { openExtensionPopup, type Anchor } from './extension-popup';
import { log } from './logger';

export interface IpcDeps {
  ctx: AppContext;
  windows: WindowManager;
  downloads: DownloadManager;
  preloadPath: string;
  getEngineInfo: () => EngineInfo;
  checkForUpdates?: () => Promise<void>;
  installUpdate?: () => void;
  appQuit: () => void;
  appRelaunch: () => void;
  extensions: ExtensionsService;
  extensionSession: () => Electron.Session;
  appReload: () => void;
  /** Renderer dev server, trusted like feverdream:// in development. */
  devServerUrl?: string | null;
}

function ok<T>(value: T): T {
  return value;
}

function ensureString(v: unknown, name: string): string {
  if (typeof v !== 'string') throw new Error(`${name} must be a string`);
  return v;
}

export function registerIpcHandlers(deps: IpcDeps): void {
  const { ctx, windows, downloads } = deps;
  const handle = (channel: string, fn: (event: IpcMainInvokeEvent, ...args: any[]) => unknown) => {
    ipcMain.handle(channel, async (event, ...args) => {
      if (!isTrustedSenderUrl(event.senderFrame?.url, deps.devServerUrl ?? null)) {
        log.warn(`ipc ${channel} rejected from untrusted sender`, event.senderFrame?.url ?? '(no frame)');
        throw new Error('untrusted sender');
      }
      try {
        return await fn(event, ...args);
      } catch (err) {
        const message = (err as Error)?.message ?? String(err);
        log.warn(`ipc ${channel} failed:`, message);
        throw new Error(message);
      }
    });
  };

  const activeWindowId = () => ctx.windows.getActiveWindowId();

  /* ------------------------------- app ---------------------------------- */
  handle(IPC.appInfo, () => ok(deps.getEngineInfo()));
  handle(IPC.engineInfo, () => ok(deps.getEngineInfo()));

  handle(IPC.appOpenExternal, async (_e, url: string) => {
    const target = ensureString(url, 'url');
    if (!/^(https?:|mailto:)/i.test(target)) throw new Error('blocked external URL scheme');
    await shell.openExternal(target);
  });

  // Only open paths the app itself owns: an installed mod's directory or a
  // download's save path. The renderer must not open arbitrary filesystem
  // paths (e.g. ~/.ssh) via a compromised or buggy mod UI.
  const assertOwnedPath = (p: string): void => {
    const target = path.resolve(ensureString(p, 'path'));
    const owned = new Set<string>();
    for (const m of ctx.mods.list()) if (m.dir) owned.add(path.resolve(m.dir));
    for (const d of ctx.downloads.list()) if (d.savePath) owned.add(path.resolve(d.savePath));
    if (!owned.has(target)) throw new Error('blocked path');
  };
  handle(IPC.appOpenPath, async (_e, p: string) => {
    assertOwnedPath(p);
    return shell.openPath(ensureString(p, 'path'));
  });
  handle(IPC.appShowItemInFolder, async (_e, p: string) => {
    assertOwnedPath(p);
    shell.showItemInFolder(ensureString(p, 'path'));
  });
  handle(IPC.appQuit, () => deps.appQuit());
  handle(IPC.appRelaunch, () => deps.appRelaunch());
  handle(IPC.appReload, () => deps.appReload());
  handle(IPC.appCheckUpdate, async () => {
    await deps.checkForUpdates?.();
  });
  handle(IPC.appInstallUpdate, () => deps.installUpdate?.());
  handle(IPC.appNotificationDismiss, () => undefined);
  let startupNoticesTaken = false;
  handle(IPC.appNotificationsPending, (): AppNotification[] => {
    if (startupNoticesTaken) return [];
    startupNoticesTaken = true;
    const backup = ctx.db.quarantinedBackup;
    if (!backup) return [];
    return [{
      id: 'db-quarantined',
      level: 'warning',
      title: 'Your browsing data could not be read and was reset',
      message: `The damaged file was kept as ${path.basename(backup)} in your profile folder.`,
      createdAt: Date.now(),
    }];
  });

  /* ------------------------------ window -------------------------------- */
  handle(IPC.windowCreate, async (_e, opts?: { private?: boolean; url?: string }) => ok(await windows.create(opts ?? {})));
  handle(IPC.windowClose, async (_e, windowId?: string) => {
    await windows.close(windowId);
  });
  handle(IPC.windowMinimize, async (_e, windowId?: string) => {
    await windows.minimize(windowId);
  });
  handle(IPC.windowToggleMaximize, async (_e, windowId?: string) => {
    await windows.toggleMaximize(windowId);
  });
  handle(IPC.windowToggleFullscreen, async (_e, windowId?: string) => {
    await windows.toggleFullscreen(windowId);
  });
  handle(IPC.windowFocus, async (_e, windowId: string) => {
    await windows.focus(windowId);
  });
  handle(IPC.windowList, () => ok(windows.list()));
  handle(IPC.windowState, (_e, windowId?: string) => ok(windows.state(windowId ?? activeWindowId() ?? undefined)));

  /* ------------------------------- tabs --------------------------------- */
  const resolveWindow = (windowId?: string) => {
    const wid = windowId || activeWindowId();
    if (!wid) throw new Error('no active window');
    return wid;
  };

  handle(IPC.tabCreate, async (_e, opts?: { url?: string; windowId?: string; active?: boolean; private?: boolean; index?: number }) => {
    const wid = resolveWindow(opts?.windowId);
    const active = opts?.active;
    // If called from an internal page (newtab, etc.), keep focus on that page
    // unless the caller explicitly asked for activation.
    return ok(await ctx.tabs.create(wid, { url: opts?.url, active, private: opts?.private, index: opts?.index }));
  });

  handle(IPC.tabClose, async (_e, tabId: string, windowId?: string) => {
    void windowId;
    await ctx.tabs.close(tabId);
  });
  handle(IPC.tabActivate, async (_e, tabId: string, windowId?: string) => {
    await ctx.tabs.activate(tabId, windowId);
  });
  handle(IPC.tabNavigate, async (_e, tabId: string, url: string) => {
    await ctx.tabs.navigate(tabId, url);
  });
  handle(IPC.tabGoBack, async (_e, tabId: string) => {
    await ctx.tabs.goBack(tabId);
  });
  handle(IPC.tabGoForward, async (_e, tabId: string) => {
    await ctx.tabs.goForward(tabId);
  });
  handle(IPC.tabReload, async (_e, tabId: string, ignoreCache?: boolean) => {
    await ctx.tabs.reload(tabId, ignoreCache);
  });
  handle(IPC.tabStop, async (_e, tabId: string) => {
    await ctx.tabs.stop(tabId);
  });
  handle(IPC.tabSetMuted, async (_e, tabId: string, muted: boolean) => {
    await ctx.tabs.setMuted(tabId, muted);
  });
  handle(IPC.tabSetPinned, async (_e, tabId: string, pinned: boolean) => {
    await ctx.tabs.setPinned(tabId, pinned);
  });
  handle(IPC.tabSetZoom, async (_e, tabId: string, factor: number) => {
    await ctx.tabs.setZoom(tabId, factor);
  });
  handle(IPC.tabDuplicate, async (_e, tabId: string) => ok(await ctx.tabs.duplicate(tabId)));
  handle(IPC.tabMove, async (_e, tabId: string, windowId: string, index?: number) => {
    await ctx.tabs.move(tabId, windowId, index);
  });
  handle(IPC.tabReorder, async (_e, windowId: string, tabIds: string[]) => {
    await ctx.tabs.reorder(windowId, tabIds);
  });
  handle(IPC.tabOpenDevTools, async (_e, tabId: string) => {
    await ctx.tabs.openDevTools(tabId);
  });
  handle(IPC.tabToggleDevTools, async (_e, tabId: string) => {
    await ctx.tabs.toggleDevTools(tabId);
  });
  handle(IPC.tabFind, async (_e, tabId: string, text: string, opts?: { forward?: boolean; findNext?: boolean; matchCase?: boolean }) => {
    return ok(await ctx.tabs.find(tabId, text, opts));
  });
  handle(IPC.tabFindStop, async (_e, tabId: string, action?: 'clearSelection' | 'keepSelection' | 'activateSelection') => {
    await ctx.tabs.findStop(tabId, action);
  });
  handle(IPC.tabPrint, async (_e, tabId: string) => {
    await ctx.tabs.print(tabId);
  });
  handle(IPC.tabViewSource, async (_e, tabId: string) => {
    await ctx.tabs.viewSource(tabId);
  });
  handle(IPC.tabSleep, async (_e, tabId: string) => {
    await ctx.tabs.sleep(tabId);
  });
  handle(IPC.tabWake, async (_e, tabId: string) => {
    await ctx.tabs.wake(tabId);
  });
  handle(IPC.tabSleepAllInactive, async (_e, windowId?: string) => ok(await ctx.tabs.sleepAllInactive(windowId)));
  handle(IPC.tabList, (_e, windowId?: string) => ok(ctx.tabs.list(windowId ?? activeWindowId() ?? undefined)));
  handle(IPC.tabGet, (_e, tabId: string) => ok(ctx.tabs.get(tabId)));
  handle(IPC.tabCloseOthers, async (_e, tabId: string) => {
    await ctx.tabs.closeOthers(tabId);
  });
  handle(IPC.tabCloseToRight, async (_e, tabId: string) => {
    await ctx.tabs.closeToRight(tabId);
  });
  handle(IPC.tabReopenClosed, () => {
    ctx.tabs.reopenClosed();
  });

  /* ------------------------------ groups -------------------------------- */
  handle(IPC.groupCreate, async (_e, windowId: string, name: string, color: string, tabIds?: string[]) => {
    const group = ctx.groups.create(name, color);
    // Await assignment so callers listing tabs immediately after create see the groupId.
    if (tabIds) for (const id of tabIds) await ctx.tabs.setGroup(id, group.id);
    void windowId;
    return ok(group);
  });
  handle(IPC.groupUpdate, (_e, groupId: string, patch: Partial<Pick<TabGroup, 'name' | 'color' | 'collapsed'>>) => ok(ctx.groups.update(groupId, patch)));
  handle(IPC.groupDelete, (_e, groupId: string) => {
    ctx.groups.remove(groupId);
    for (const tab of ctx.tabs.list()) if (tab.groupId === groupId) void ctx.tabs.setGroup(tab.id, null);
  });
  handle(IPC.groupList, () => ok(ctx.groups.list()));
  handle(IPC.groupAssign, async (_e, tabId: string, groupId: string | null) => {
    // Never attach a tab to a group that does not exist (dangling groupId
    // from a stale renderer or a group deleted mid-flight).
    if (groupId !== null && !ctx.groups.get(groupId)) return ok(null);
    await ctx.tabs.setGroup(tabId, groupId);
    return ok(null);
  });

  /* ------------------------------ address ------------------------------- */
  handle(IPC.addressResolve, (_e, query: string, opts?: { searchEngineId?: string; customSearchUrl?: string }) => {
    const settings = { ...ctx.settings.get(), ...(opts ?? {}) };
    return ok(resolveAddress(query, settings));
  });
  handle(IPC.addressSuggest, (_e, query: string) => ok(buildSuggestionsFor(ctx, query)));

  /* ----------------------------- bookmarks ------------------------------ */
  handle(IPC.bookmarksList, () => ok(ctx.bookmarks.list()));
  handle(IPC.bookmarksAdd, (_e, input: { url: string; title: string; folder?: string | null; favicon?: string | null }) => {
    const bm = ctx.bookmarks.add(input);
    return ok(bm);
  });
  handle(IPC.bookmarksRemove, (_e, id: string) => {
    ctx.bookmarks.remove(id);
  });
  handle(IPC.bookmarksUpdate, (_e, id: string, patch: Record<string, unknown>) => ok(ctx.bookmarks.update(id, patch)));
  handle(IPC.bookmarksReorder, (_e, ids: string[]) => {
    ctx.bookmarks.reorder(ids);
  });
  handle(IPC.bookmarksToggleForTab, (_e, tabId: string) => {
    const tab = ctx.tabs.get(tabId);
    if (!tab) return ok({ bookmarked: false });
    const existing = ctx.bookmarks.findByUrl(tab.url);
    if (existing) {
      ctx.bookmarks.remove(existing.id);
      return ok({ bookmarked: false });
    }
    const bookmark = ctx.bookmarks.add({ url: tab.url, title: tab.title, favicon: tab.favicon });
    return ok({ bookmarked: true, bookmark });
  });
  handle(IPC.bookmarksIsBookmarked, (_e, url: string) => ok(ctx.bookmarks.findByUrl(url)));
  handle(IPC.bookmarksImport, async (_e, filePath?: string) => {
    let target = filePath;
    if (!target) {
      const res = await dialog.showOpenDialog({ properties: ['openFile'], filters: [{ name: 'Bookmarks HTML', extensions: ['html', 'htm'] }] });
      if (res.canceled || !res.filePaths[0]) return ok(emptyImport());
      target = res.filePaths[0];
    }
    return ok(await ctx.bookmarks.importFromHtml(target));
  });
  handle(IPC.bookmarksExport, async () => ok(await ctx.bookmarks.exportFile()));

  /* ------------------------------ history ------------------------------- */
  handle(IPC.historyList, (_e, opts?: { limit?: number; offset?: number }) => ok(ctx.history.recent(opts)));
  handle(IPC.historySearch, (_e, query: string, limit?: number) => ok(ctx.history.search(query, limit)));
  handle(IPC.historyDelete, (_e, id: string) => {
    ctx.history.remove(id);
    broadcastHistoryChanged(ctx);
  });
  handle(IPC.historyDeleteRange, (_e, start: number, end: number) => {
    const n = ctx.history.removeRange(start, end);
    broadcastHistoryChanged(ctx);
    return ok(n);
  });
  handle(IPC.historyClear, () => {
    ctx.history.clear();
    broadcastHistoryChanged(ctx);
  });

  /* ----------------------------- downloads ------------------------------ */
  handle(IPC.downloadsList, () => ok(ctx.downloads.list()));
  handle(IPC.downloadsPause, (_e, id: string) => downloads.pause(id));
  handle(IPC.downloadsResume, (_e, id: string) => downloads.resume(id));
  handle(IPC.downloadsCancel, (_e, id: string) => downloads.cancel(id));
  handle(IPC.downloadsRetry, async (_e, id: string) => {
    await downloads.retry(id);
  });
  handle(IPC.downloadsRemove, (_e, id: string) => downloads.remove(id));
  handle(IPC.downloadsClear, () => downloads.clear());
  handle(IPC.downloadsOpen, (_e, id: string) => downloads.open(id));
  handle(IPC.downloadsShow, (_e, id: string) => downloads.show(id));

  /* ------------------------------ settings ------------------------------ */
  handle(IPC.settingsGet, () => ok(ctx.settings.get()));
  handle(IPC.settingsSet, async (_e, patch: Partial<Settings>) => ok(await applySettingsPatch(ctx, patch)));
  handle(IPC.settingsReset, async () => {
    // Reset must behave like a patch of every field back to its default:
    // run the same side-effect path (layout, DoH, vault auto-lock, sync
    // notification, live broadcast to chrome/rail/internal tabs) so the UI
    // never keeps stale theme/density/CSS until the next restart.
    const before = ctx.settings.get();
    const next = ctx.settings.reset();
    await afterSettingsChanged(ctx, before, next);
    return ok(next);
  });

  /* ------------------------------- shields ------------------------------ */
  handle(IPC.shieldsSiteReport, (_e, origin: string) => ok(ctx.shields.siteReport(normalizeOrigin(origin))));
  handle(IPC.shieldsSetSite, (_e, origin: string, patch: Partial<ShieldSiteSettings>) => {
    const report = ctx.shields.setSite(normalizeOrigin(origin), patch);
    windows.broadcast(IPC.shieldsChanged, { origin: report.origin, report });
    return ok(report);
  });
  handle(IPC.shieldsResetSite, (_e, origin: string) => {
    const report = ctx.shields.resetSite(normalizeOrigin(origin));
    windows.broadcast(IPC.shieldsChanged, { origin: report.origin, report });
    return ok(report);
  });
  handle(IPC.shieldsResetAllSites, () => {
    ctx.shields.resetAllSites();
    if (activeWindowId()) windows.refreshChrome(activeWindowId() ?? undefined);
  });
  handle(IPC.shieldsToggle, (_e, tabId: string, enabled: boolean) => {
    const report = ctx.shields.toggleForTab(tabId, enabled);
    if (report) {
      const tab = ctx.tabs.get(tabId);
      windows.broadcast(IPC.shieldsChanged, { origin: report.origin, report }, { windowId: tab?.windowId });
      // Reload the active tab so cosmetic/network changes apply immediately.
      void ctx.tabs.reload(tabId).catch(() => undefined);
    }
    return ok(report);
  });
  handle(IPC.shieldsReport, (_e, tabId: string) => ok(ctx.shields.countersForTab(tabId)));
  handle(IPC.shieldsLists, () => ok(ctx.shields.lists()));
  handle(IPC.shieldsSetListEnabled, (_e, id: string, enabled: boolean) => {
    const lists = ctx.shields.setListEnabled(id, enabled);
    windows.broadcast(IPC.shieldsListsChanged, lists);
    return ok(lists);
  });
  handle(IPC.shieldsUpdateLists, async () => {
    const lists = await ctx.shields.updateLists();
    windows.broadcast(IPC.shieldsListsChanged, lists);
    return ok(lists);
  });

  /* ----------------------------- permissions ---------------------------- */
  handle(IPC.permissionsList, () => ok(ctx.permissions.list()));
  handle(IPC.permissionsSet, (_e, origin: string, permission: string, decision: 'allow' | 'deny' | 'ask') => {
    ctx.permissions.set(normalizeOrigin(origin), permission, decision);
  });
  handle(IPC.permissionsClear, (_e, origin?: string) => {
    ctx.permissions.clear(origin ? normalizeOrigin(origin) : undefined);
  });
  handle(IPC.permissionsRespond, (_e, id: string, decision: 'allow' | 'deny', remember: boolean) => {
    ctx.permissions.respond(id, decision, remember);
  });

  /* ------------------------------ privacy ------------------------------- */
  handle(IPC.privacyClear, async (_e, opts: ClearBrowsingDataOptions) => {
    await clearBrowsingData(ctx, opts);
  });

  /* -------------------------------- vault ------------------------------- */
  handle(IPC.vaultStatus, () => ok(ctx.vault.status()));
  handle(IPC.vaultInit, async (_e, masterPassword: string) => {
    const res = await ctx.vault.initVault(masterPassword);
    windows.broadcast(IPC.vaultChanged, ctx.vault.status());
    return ok(res);
  });
  handle(IPC.vaultUnlock, async (_e, masterPassword: string) => {
    const st = await ctx.vault.unlock(masterPassword);
    windows.broadcast(IPC.vaultChanged, st);
    return ok(st);
  });
  handle(IPC.vaultLock, async () => {
    await ctx.vault.lock();
    windows.broadcast(IPC.vaultLocked, null);
    windows.broadcast(IPC.vaultChanged, ctx.vault.status());
  });
  handle(IPC.vaultRecover, async (_e, recoveryCode: string, newPassword: string) => {
    await ctx.vault.recover(recoveryCode, newPassword);
    windows.broadcast(IPC.vaultChanged, ctx.vault.status());
  });
  handle(IPC.vaultChangePassword, async (_e, current: string, next: string) => {
    await ctx.vault.changePassword(current, next);
  });
  handle(IPC.vaultEntries, () => ok(ctx.vault.entries()));
  handle(IPC.vaultGetEntry, async (_e, id: string) => ok(await ctx.vault.getEntry(id)));
  handle(IPC.vaultAddEntry, async (_e, input: { title: string; username: string; password: string; url?: string; notes?: string; folder?: string }) => {
    const entry = await ctx.vault.addEntry(input);
    windows.broadcast(IPC.vaultChanged, ctx.vault.status());
    ctx.sync.onLocalChange('passwords');
    return ok(entry);
  });
  handle(IPC.vaultUpdateEntry, async (_e, id: string, patch: Partial<VaultEntry>) => {
    const entry = await ctx.vault.updateEntry(id, patch);
    windows.broadcast(IPC.vaultChanged, ctx.vault.status());
    ctx.sync.onLocalChange('passwords');
    return ok(entry);
  });
  handle(IPC.vaultDeleteEntry, async (_e, id: string) => {
    await ctx.vault.deleteEntry(id);
    windows.broadcast(IPC.vaultChanged, ctx.vault.status());
    ctx.sync.onLocalChange('passwords');
  });
  handle(IPC.vaultGenerate, (_e, opts: PasswordGeneratorOptions) => ok(ctx.vault.generate(opts)));
  handle(IPC.vaultFindForUrl, (_e, url: string) => ok(ctx.vault.findForUrl(url)));
  handle(IPC.vaultCopyPassword, async (_e, id: string) => {
    await ctx.vault.copyPassword(id);
  });
  handle(IPC.vaultCopyUsername, async (_e, id: string) => {
    await ctx.vault.copyUsername(id);
  });
  handle(IPC.vaultImportCsv, async (_e, csv: string) => {
    const summary = await ctx.vault.importCsv(csv);
    ctx.sync.onLocalChange('passwords');
    windows.broadcast(IPC.vaultChanged, ctx.vault.status());
    return ok(summary);
  });
  handle(IPC.vaultExportCsv, async () => ok(await ctx.vault.exportCsv()));
  handle(IPC.vaultExportBackup, async () => ok(await ctx.vault.exportBackup()));
  handle(IPC.vaultSetAutoLock, async (_e, minutes: number) => {
    await ctx.vault.setAutoLock(minutes);
  });

  /* -------------------------------- sync -------------------------------- */
  handle(IPC.syncStatus, () => ok(ctx.sync.status()));
  handle(IPC.syncAccount, async () => ok(await ctx.sync.account()));
  handle(IPC.syncConnect, async () => {
    const st = await ctx.sync.connect(activeWindowId() ?? undefined);
    windows.broadcast(IPC.syncChanged, st);
    return ok(st);
  });
  handle(IPC.syncDisconnect, async (_e, opts?: { deleteRemote?: boolean }) => {
    const st = await ctx.sync.disconnect(opts);
    windows.broadcast(IPC.syncChanged, st);
    return ok(st);
  });
  handle(IPC.syncNow, async () => {
    const st = await ctx.sync.syncNow();
    windows.broadcast(IPC.syncChanged, st);
    return ok(st);
  });
  handle(IPC.syncConfigure, async (_e, opts: { clientId?: string; history?: boolean; openTabs?: boolean; mods?: boolean; intervalMinutes?: number }) => {
    const st = await ctx.sync.configure(opts);
    windows.broadcast(IPC.syncChanged, st);
    return ok(st);
  });

  /* ----------------------------- extensions ----------------------------- */
  const ext = deps.extensions;
  handle(IPC.extensionsList, () => ok(ext.list()));
  handle(IPC.extensionsInstallWebStore, async (_e, input: string) => ok(await ext.installFromWebStore(ensureString(input, 'input'))));
  handle(IPC.extensionsInstallFile, async (event) => {
    const parent = BrowserWindow.fromWebContents(event.sender) ?? undefined;
    const opts = { properties: ['openFile' as const], filters: [{ name: 'Chrome extension', extensions: ['crx', 'zip'] }] };
    const res = parent ? await dialog.showOpenDialog(parent, opts) : await dialog.showOpenDialog(opts);
    if (res.canceled || !res.filePaths[0]) return ok(null);
    return ok(await ext.installFromFile(res.filePaths[0]));
  });
  handle(IPC.extensionsLoadUnpacked, async (event) => {
    const parent = BrowserWindow.fromWebContents(event.sender) ?? undefined;
    const opts = { properties: ['openDirectory' as const] };
    const res = parent ? await dialog.showOpenDialog(parent, opts) : await dialog.showOpenDialog(opts);
    if (res.canceled || !res.filePaths[0]) return ok(null);
    return ok(await ext.installFromFolder(res.filePaths[0]));
  });
  handle(IPC.extensionsRemove, async (_e, id: string) => ext.remove(ensureString(id, 'id')));
  handle(IPC.extensionsSetEnabled, async (_e, id: string, enabled: boolean) => ext.setEnabled(ensureString(id, 'id'), enabled === true));
  handle(IPC.extensionsOpenPopup, async (event, id: string, anchor: Anchor) => {
    const url = ext.popupUrl(ensureString(id, 'id'));
    const rec = [...windows.records.values()].find((r) => r.chromeView.webContents.id === event.sender.id);
    const nums = anchor && [anchor.x, anchor.y, anchor.width, anchor.height].every((n) => Number.isFinite(n));
    if (!url || !rec || rec.base.isDestroyed() || !nums) return ok(false);
    const view = rec.chromeView.getBounds();
    return ok(await openExtensionPopup(rec.base, deps.extensionSession(), url, anchor, { x: view.x, y: view.y }));
  });

  /* -------------------------------- mods -------------------------------- */
  handle(IPC.modsList, () => ok(ctx.mods.list()));
  handle(IPC.modsInstallFile, async (_e, filePath?: string) => {
    const res = await ctx.mods.installFile(filePath, activeWindowId() ?? undefined);
    if (res?.ok) windows.broadcast(IPC.modsChanged, ctx.mods.list());
    return ok(res);
  });
  handle(IPC.modsInstallFromUrl, async (_e, url: string) => {
    const res = await ctx.mods.installUrl(url);
    if (res.ok) windows.broadcast(IPC.modsChanged, ctx.mods.list());
    return ok(res);
  });
  handle(IPC.modsUninstall, async (_e, id: string) => {
    await ctx.mods.uninstall(id);
    windows.broadcast(IPC.modsChanged, ctx.mods.list());
  });
  handle(IPC.modsSetEnabled, async (_e, id: string, enabled: boolean) => {
    await ctx.mods.setEnabled(id, enabled);
    windows.broadcast(IPC.modsChanged, ctx.mods.list());
  });
  handle(IPC.modsActivate, async (_e, id: string | null) => {
    await ctx.mods.activate(id);
    windows.broadcast(IPC.modsChanged, ctx.mods.list());
    windows.broadcast(IPC.settingsChanged, ctx.settings.get(), { includeTabs: true });
  });
  handle(IPC.modsGetManifest, async (_e, id: string) => ok(await ctx.mods.getManifest(id)));
  handle(IPC.modsExport, async (_e, id: string, dest?: string) => ok(await ctx.mods.exportMod(id, dest)));
  handle(IPC.modsReadAsset, async (_e, modId: string, relPath: string) => ok(await ctx.mods.readAsset(modId, relPath)));

  /* -------------------------------- media ------------------------------- */
  handle(IPC.mediaList, () => ok(ctx.media.list()));
  handle(IPC.mediaCommand, (_e, tabId: string, command: { command: string; value?: number }) => {
    ctx.media.command(tabId, command as never);
  });
  handle(IPC.mediaSetSiteMuted, (_e, site: string, muted: boolean) => {
    ctx.media.setSiteMuted(site, muted);
  });
  handle(IPC.mediaSitePrefs, () => ok(ctx.media.sitePrefs()));

  /* ----------------------------- mini player ---------------------------- */
  handle(IPC.miniPlayerOpen, async (_e, tabId: string) => {
    await ctx.miniPlayer.open(tabId);
    ctx.bus.emit('miniplayer:changed', ctx.miniPlayer.state());
  });
  handle(IPC.miniPlayerClose, async () => {
    await ctx.miniPlayer.close();
    ctx.bus.emit('miniplayer:changed', ctx.miniPlayer.state());
  });
  handle(IPC.miniPlayerSetBounds, async (_e, bounds: { x: number; y: number; width: number; height: number }) => {
    await ctx.miniPlayer.setBounds(bounds);
  });
  handle(IPC.miniPlayerPin, async (_e, pinned: boolean) => {
    await ctx.miniPlayer.pin(pinned);
  });
  handle(IPC.miniPlayerDockToCorner, async (_e, corner: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right') => {
    await ctx.miniPlayer.dockToCorner(corner);
  });
  handle(IPC.miniPlayerState, () => ok(ctx.miniPlayer.state()));

  /* ------------------------------ rail drawer ---------------------------- */
  handle(IPC.railPanelSet, (event, width: number) => {
    // Only a window's own rail view may resize its drawer.
    const rec = [...windows.records.values()].find((r) => r.railView.webContents.id === event.sender.id);
    if (rec) windows.setRailPanel(rec.id, width);
  });

  handle(IPC.chromeMetrics, (event, height: number, overlay: number | 'full') => {
    const rec = [...windows.records.values()].find((r) => r.chromeView.webContents.id === event.sender.id);
    if (rec) windows.setChromeMetrics(rec.id, Number(height), overlay === 'full' ? 'full' : Number(overlay));
  });

  /* ---------------------------- sidebar apps ---------------------------- */
  handle(IPC.sidebarAppsList, () => ok(ctx.sidebar.list()));
  handle(IPC.sidebarAppsAdd, (_e, app: { name: string; url: string; icon?: string; notifications?: boolean }) => {
    const created = ctx.sidebar.add(app);
    windows.broadcast(IPC.sidebarAppsChanged, ctx.sidebar.list());
    return ok(created);
  });
  handle(IPC.sidebarAppsUpdate, (_e, id: string, patch: Partial<SidebarApp>) => {
    const updated = ctx.sidebar.update(id, patch);
    windows.broadcast(IPC.sidebarAppsChanged, ctx.sidebar.list());
    return ok(updated);
  });
  handle(IPC.sidebarAppsRemove, async (_e, id: string) => {
    await ctx.sidebar.remove(id);
    windows.broadcast(IPC.sidebarAppsChanged, ctx.sidebar.list());
  });
  handle(IPC.sidebarAppsReorder, (_e, ids: string[]) => {
    ctx.sidebar.reorder(ids);
    windows.broadcast(IPC.sidebarAppsChanged, ctx.sidebar.list());
  });
  handle(IPC.sidebarAppsOpen, async (_e, id: string) => {
    const appItem = ctx.sidebar.list().find((a) => a.id === id);
    if (!appItem) return;
    const wid = activeWindowId();
    if (!wid) return;
    // Opening the same app again closes the panel.
    if (windows.activeSidebarApp(wid) === id) {
      windows.hideSidebarApp(wid);
      ctx.sidebar.setActive(null, wid);
      return;
    }
    ctx.sidebar.open(id, wid);
    await windows.showSidebarApp(wid, id, appItem.url, appItem.partition);
  });
  handle(IPC.sidebarAppsClose, async () => {
    const wid = activeWindowId();
    if (!wid) return;
    windows.hideSidebarApp(wid);
    ctx.sidebar.setActive(null, wid);
  });
  handle(IPC.sidebarAppsActive, () => ok(activeWindowId() ? windows.activeSidebarApp(activeWindowId()!) : null));

  /* ------------------------------- control ------------------------------ */
  handle(IPC.controlMetrics, () => ok(ctx.control.metrics()));
  handle(IPC.controlKillTab, async (_e, tabId: string) => {
    await ctx.control.killTab(tabId);
  });
  handle(IPC.controlMemoryInfo, async () => ok(await ctx.control.memoryInfo()));

  /* ------------------------------ new tab ------------------------------- */
  handle(IPC.newTabShortcuts, () => ok(ctx.shortcuts.list()));
  handle(IPC.newTabAddShortcut, (_e, s: { title: string; url: string }) => {
    const created = ctx.shortcuts.add({ title: s.title, url: s.url });
    return ok(created);
  });
  handle(IPC.newTabRemoveShortcut, (_e, id: string) => {
    ctx.shortcuts.remove(id);
  });

  /* ------------------------------- import ------------------------------- */
  handle(IPC.importDetect, async () => ok(await ctx.importer.detect()));
  handle(IPC.importRun, async (_e, browserId: string, opts: { passwords: boolean; bookmarks: boolean; history: boolean }) => ok(await ctx.importer.run(browserId, opts)));

  /* -------------------- content (from tab content preload) -------------- */
  // Registered with ipcMain.on (send / sendSync) in a separate function so the
  // sync channels are never wrapped in async handlers.
}

/* ------------------------------------------------------------------------ */
/* helpers                                                                   */
/* ------------------------------------------------------------------------ */

export function normalizeOrigin(input: string): string {
  if (!input) return '';
  try {
    const origin = new URL(input).origin;
    // Opaque origins (javascript:, data:, file:) serialize as the literal
    // string "null" — returning it would merge every opaque origin into one
    // permissions bucket. Keep the raw input so keys stay distinct.
    if (origin === 'null') return input;
    return origin;
  } catch {
    if (/^[a-z0-9.-]+(:\d+)?$/i.test(input)) return `${input}`;
    return input;
  }
}

export function emptyImport(): ImportSummary {
  return { passwords: 0, bookmarks: 0, history: 0, settings: 0, skipped: 0, errors: [] };
}

export function broadcastHistoryChanged(ctx: AppContext): void {
  ctx.windows.broadcast(IPC.historyChanged, null);
}

export function buildSuggestionsFor(ctx: AppContext, query: string): AddressSuggestion[] {
  const history = ctx.history.recent({ limit: 120 }).map((h) => ({ url: h.url, title: h.title, favicon: h.favicon }));
  // Cap the fuzzy-scored set: at 5k bookmarks the full list costs ~5.8ms
  // per keystroke; the top-500 by sort_order keeps suggestions responsive.
  const bookmarks = ctx.bookmarks.list().slice(0, 500).map((b) => ({ url: b.url, title: b.title, favicon: b.favicon }));
  const openTabs = ctx.tabs.list().map((t) => ({ id: t.id, url: t.url, title: t.title }));
  const shortcuts = ctx.shortcuts.list().map((s) => ({ title: s.title, url: s.url }));
  return buildSuggestions(query, { history, bookmarks, openTabs, shortcuts }, ctx.settings.get());
}

async function applySettingsPatch(ctx: AppContext, patch: Partial<Settings>): Promise<Settings> {
  const before = ctx.settings.get();
  // Guard a few fields that need validation.
  const clean: Partial<Settings> = { ...patch };
  if (typeof clean.sidebarWidth === 'number') clean.sidebarWidth = Math.max(44, Math.min(80, clean.sidebarWidth));
  if (typeof clean.soundVolume === 'number') clean.soundVolume = Math.max(0, Math.min(1, clean.soundVolume));
  if (typeof clean.backgroundMusicVolume === 'number') clean.backgroundMusicVolume = Math.max(0, Math.min(1, clean.backgroundMusicVolume));
  if (typeof clean.autoSleepMinutes === 'number') clean.autoSleepMinutes = Math.max(0, Math.min(24 * 60, Math.floor(clean.autoSleepMinutes)));
  if (typeof clean.vaultAutoLockMinutes === 'number') clean.vaultAutoLockMinutes = Math.max(0, Math.min(24 * 60, Math.floor(clean.vaultAutoLockMinutes)));
  if (typeof clean.dohProvider === 'string' && clean.dohProvider !== 'custom' && !/^https:\/\//i.test(clean.dohProvider)) delete clean.dohProvider;

  const next = ctx.settings.set(clean);
  await afterSettingsChanged(ctx, before, next);
  return next;
}

/** Settings replaced by sync: same layout refresh and UI delivery as a local change. */
export function afterSyncedSettings(ctx: AppContext): void {
  for (const w of ctx.windows.list()) ctx.windows.applyLayout(w.id);
  ctx.windows.broadcast(IPC.settingsChanged, ctx.settings.get(), { includeTabs: true });
}

/** Side effects shared by settings.set (patch) and settings.reset (all fields). */
async function afterSettingsChanged(ctx: AppContext, before: Settings, next: Settings): Promise<void> {
  // Side effects.
  const layoutChanged = before.showBookmarksBar !== next.showBookmarksBar || before.sidebarVisible !== next.sidebarVisible || before.density !== next.density || before.tabLayout !== next.tabLayout;
  if (layoutChanged) {
    for (const w of ctx.windows.list()) ctx.windows.applyLayout(w.id);
  }
  if (before.spellcheck !== next.spellcheck) {
    for (const w of ctx.windows.list()) {
      try {
        const rec = (ctx.windows as unknown as WindowManager).records.get(w.id);
        void rec;
      } catch {
        /* ignore */
      }
    }
  }
  if (before.vaultAutoLockMinutes !== next.vaultAutoLockMinutes && ctx.vault) {
    try {
      await ctx.vault.setAutoLock(next.vaultAutoLockMinutes);
    } catch {
      /* ignore */
    }
  }
  // Deliver settings to tab views too so open internal pages (and theme
  // changes) update live without forcing a chrome/rail reload.
  ctx.windows.broadcast(IPC.settingsChanged, next, { includeTabs: true });
  if (ctx.sync) ctx.sync.onLocalChange('settings');
}

export async function clearBrowsingData(ctx: AppContext, opts: ClearBrowsingDataOptions): Promise<void> {
  const { session } = await import('electron');
  const partitions = ['persist:feverdream'];
  for (const w of ctx.windows.list()) if (w.isPrivate) partitions.push(`private:${w.id}`);
  for (const p of partitions) {
    try {
      const ses = session.fromPartition(p);
      if (opts.cache) await ses.clearCache();
      if (opts.cookies) await ses.clearStorageData({ storages: ['cookies'] });
      if (opts.siteData) await ses.clearStorageData({ storages: ['localstorage', 'indexdb', 'serviceworkers', 'cachestorage', 'shadercache', 'filesystem'] });
    } catch (err) {
      log.warn('clearBrowsingData session error', (err as Error).message);
    }
  }
  if (opts.history) {
    ctx.history.clear();
    broadcastHistoryChanged(ctx);
  }
  if (opts.downloads) {
    ctx.downloads.clear(false);
    ctx.windows.broadcast(IPC.downloadsChanged, ctx.downloads.list());
  }
  if (opts.sessions) {
    try {
      ctx.db.run("DELETE FROM tab_sessions");
    } catch {
      /* ignore */
    }
  }
}

export type { PasswordGeneratorOptions, PwGenOptions, ModManifest, InstalledMod, ModImportResult, NewTabShortcut, MediaInfo, SyncStatus, VaultEntrySummary, VaultStatus, WindowState, EngineInfo, PermissionRecord, UpdateStatus, AppNotification, VaultEntry, BuiltinMods };

type BuiltinMods = typeof BUILTIN_MODS;
