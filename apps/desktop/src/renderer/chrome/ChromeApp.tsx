import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  RotateCw,
  X,
  Home,
  Download,
  Clock,
  Bookmark,
  Settings,
  Shield,
  Lock,
  Moon,
  Search,
  ChevronUp,
  ChevronDown,
  KeyRound,
  Gauge,
  Plus,
  RefreshCw,
  Palette,
  Puzzle,
  Command,
} from 'lucide-react';
import type { AppNotification, Bookmark as BookmarkT, UpdateStatus } from '@shared/types';
import type { PasswordCapturedPayload, PermissionRequestPayload, UiCommand } from '@shared/ipc';
import { useBrowserState } from './useBrowserState';
import { TabStrip } from './TabStrip';
import { Omnibox, BookmarkStar } from './Omnibox';
import { DownloadPanel } from './DownloadPanel';
import { Favicon } from './Favicon';
import { GroupBar } from './GroupBar';
import { ToastStack, type ToastItem } from './ToastStack';
import { PermissionPrompt } from './PermissionPrompt';
import { dequeuePermission, enqueuePermission } from './permissionQueue';
import { CommandPalette, type PaletteAction } from './CommandPalette';
import { ThemePopover } from './ThemePopover';
import { cx, displayUrl, fd, isMac, playSound, configureSounds, applyTheme } from '../lib/fd';
import { THEMES, resolveThemeId } from '../lib/themes';
import { TitleBar } from './TitleBar';
import { useChromeMetrics } from './chromeMetrics';
import { ExtensionsMenu } from './ExtensionsMenu';
import { GROUP_COLORS } from '../lib/groups';

export function ChromeApp() {
  const state = useBrowserState();
  const { windowId, tabs, activeTab, settings, groups, windowState } = state;
  const [downloadOpen, setDownloadOpen] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [findResult, setFindResult] = useState<{ matches: number; ordinal: number }>({ matches: 0, ordinal: 0 });
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [permissions, setPermissions] = useState<PermissionRequestPayload[]>([]);
  const permission = permissions[0] ?? null;
  const [update, setUpdate] = useState<UpdateStatus | null>(null);
  const [capture, setCapture] = useState<PasswordCapturedPayload | null>(null);
  const [bookmarks, setBookmarks] = useState<BookmarkT[]>([]);
  const [groupDialog, setGroupDialog] = useState(false);
  const [groupName, setGroupName] = useState('');
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [themeOpen, setThemeOpen] = useState(false);
  const findInputRef = useRef<HTMLInputElement>(null);
  const omniboxFocusRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  useChromeMetrics(rootRef);

  const pushToast = useCallback((t: Omit<ToastItem, 'id'>) => {
    const id = Math.random().toString(36).slice(2);
    setToasts((prev) => [...prev.slice(-3), { ...t, id }]);
    setTimeout(() => setToasts((prev) => prev.filter((x) => x.id !== id)), 4200);
  }, []);

  useEffect(() => {
    if (settings) {
      applyTheme(settings);
      configureSounds(settings);
    }
  }, [settings]);

  useEffect(() => {
    return fd.app.onUpdateStatus((s) => {
      setUpdate(s);
      if (s.status === 'downloaded') pushToast({ kind: 'success', text: `Update ${s.version ?? ''} ready — restart to install`, action: { label: 'Restart', run: () => void fd.app.installUpdate() } });
      if (s.status === 'available') pushToast({ kind: 'info', text: `Downloading FeverDream ${s.version ?? ''}…` });
    });
  }, [pushToast]);

  useEffect(() => {
    return fd.app.onNotification((n: AppNotification) => {
      pushToast({ kind: n.level === 'error' ? 'error' : n.level === 'success' ? 'success' : 'info', text: n.message ? `${n.title} — ${n.message}` : n.title });
    });
  }, [pushToast]);

  useEffect(() => {
    const offRequest = fd.permissions.onRequest((req) => setPermissions((q) => enqueuePermission(q, req)));
    const offResolved = fd.permissions.onResolved?.(({ id }) => setPermissions((q) => dequeuePermission(q, id)));
    return () => {
      offRequest();
      offResolved?.();
    };
  }, []);

  useEffect(() => {
    return fd.ui.onCommand((cmd: UiCommand) => {
      if (cmd.cmd === 'password-captured' && cmd.data) {
        const d = cmd.data as { origin: string; username: string; password: string; title: string; tabId: string };
        setCapture({ ...d, tabId: d.tabId ?? '', action: 'save' });
      }
      if (cmd.cmd === 'bookmark-page') void handleBookmarkPage(cmd.tabId as string);
      if (cmd.cmd === 'focus-address' || cmd.cmd === 'focus-omnibox') {
        const input = omniboxFocusRef.current?.querySelector('input') as HTMLInputElement | null;
        input?.focus();
        input?.select();
      }
      if (cmd.cmd === 'navigate' && typeof cmd.url === 'string') void openUrl(cmd.url);
      if (cmd.cmd === 'new-tab') void newTab();
      if (cmd.cmd === 'find-open') setFindOpen(true);
      if (cmd.cmd === 'find-bar') setFindOpen(!!cmd.open);
      if (cmd.cmd === 'find-next') {
        const tabId = (cmd.tabId as string) || activeTab?.id;
        if (tabId && findQuery) void doFind(tabId, findQuery, { findNext: true, forward: cmd.forward !== false });
      }
      if (cmd.cmd === 'zoom') {
        const tabId = (cmd.tabId as string) || activeTab?.id;
        if (tabId && typeof cmd.factor === 'number') void fd.tabs.setZoom(tabId, cmd.factor);
      }
      if (cmd.cmd === 'zoom-step') {
        const tabId = (cmd.tabId as string) || activeTab?.id;
        const dir = typeof cmd.dir === 'number' ? cmd.dir : 0;
        if (tabId) {
          const cur = activeTab?.zoomFactor ?? 1;
          const next = dir === 0 ? 1 : dir > 0 ? Math.min(5, cur * 1.1) : Math.max(0.25, cur / 1.1);
          void fd.tabs.setZoom(tabId, Math.round(next * 100) / 100);
        }
      }
      if (cmd.cmd === 'cycle-tab' && tabs.length > 1) {
        const delta = typeof cmd.delta === 'number' ? cmd.delta : 1;
        const idx = tabs.findIndex((t) => t.id === activeTab?.id);
        const next = tabs[(idx + delta + tabs.length) % tabs.length];
        if (next) void fd.tabs.activate(next.id);
      }
      if (cmd.cmd === 'open-settings') void openUrl('feverdream://settings');
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab?.id, findQuery]);

  useEffect(() => {
    let alive = true;
    fd.bookmarks
      .list()
      .then((b) => alive && setBookmarks(b))
      .catch(() => undefined);
    const off = fd.bookmarks.onChanged((b) => setBookmarks(b));
    return () => {
      alive = false;
      off();
    };
  }, []);

  useEffect(() => {
    return fd.tabs.onFoundInPage((tabId, result) => {
      if (tabId !== activeTab?.id) return;
      setFindResult({ matches: result.matches, ordinal: result.activeMatchOrdinal });
    });
  }, [activeTab?.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDownloadOpen(false);
        setGroupDialog(false);
        setThemeOpen(false);
        if (paletteOpen) {
          e.preventDefault();
          setPaletteOpen(false);
        }
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setFindOpen(true);
      } else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'l') {
        e.preventDefault();
        const input = omniboxFocusRef.current?.querySelector('input') as HTMLInputElement | null;
        input?.focus();
        input?.select();
      } else if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 't') {
        e.preventDefault();
        void fd.tabs.reopenClosed();
      } else if (e.ctrlKey && !e.metaKey && !e.altKey && e.key === 'Tab') {
        e.preventDefault();
        if (tabs.length > 1) {
          const idx = tabs.findIndex((t) => t.id === activeTab?.id);
          const next = tabs[(idx + (e.shiftKey ? -1 : 1) + tabs.length) % tabs.length];
          if (next) void fd.tabs.activate(next.id);
        }
      } else if ((e.metaKey || e.ctrlKey) && !e.altKey && (e.key === '=' || e.key === '+' || e.key === '-' || e.key === '_' || e.key === '0')) {
        e.preventDefault();
        const dir = e.key === '=' || e.key === '+' ? 1 : e.key === '-' || e.key === '_' ? -1 : 0;
        if (activeTab) {
          const cur = activeTab.zoomFactor ?? 1;
          const next = dir === 0 ? 1 : dir > 0 ? Math.min(5, cur * 1.1) : Math.max(0.25, cur / 1.1);
          void fd.tabs.setZoom(activeTab.id, Math.round(next * 100) / 100);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [paletteOpen, tabs, activeTab]);

  const newTab = useCallback(async () => {
    playSound('tab-open');
    try {
      // New tabs honor the user's configured New tab URL (Settings → Search & startup);
      // the main process falls back to feverdream://newtab when newTabUrl is empty/default.
      await fd.tabs.create({ windowId: windowId || undefined });
      requestAnimationFrame(() => {
        const input = omniboxFocusRef.current?.querySelector('input') as HTMLInputElement | null;
        input?.focus();
      });
    } catch (err) {
      pushToast({ kind: 'error', text: `Could not open tab: ${(err as Error).message}` });
    }
  }, [windowId, pushToast]);

  const openUrl = useCallback(
    async (url: string) => {
      if (!activeTab) {
        await fd.tabs.create({ windowId: windowId || undefined, url });
        return;
      }
      await fd.tabs.navigate(activeTab.id, url);
    },
    [activeTab, windowId],
  );

  const handleBookmarkPage = useCallback(
    async (tabId?: string) => {
      const id = tabId || activeTab?.id;
      if (!id) return;
      const r = await fd.bookmarks.toggleForTab(id);
      playSound('toggle');
      pushToast({ kind: 'success', text: r.bookmarked ? 'Bookmark added' : 'Bookmark removed' });
    },
    [activeTab?.id, pushToast],
  );

  const doFind = useCallback(async (tabId: string, text: string, opts?: { findNext?: boolean; forward?: boolean }) => {
    if (!text) {
      await fd.tabs.findStop(tabId);
      setFindResult({ matches: 0, ordinal: 0 });
      return;
    }
    try {
      const r = await fd.tabs.find(tabId, text, opts);
      setFindResult({ matches: r.matches, ordinal: r.activeMatchOrdinal });
    } catch {
      /* tab may be sleeping */
    }
  }, []);

  const closeFind = () => {
    setFindOpen(false);
    if (activeTab) void fd.tabs.findStop(activeTab.id);
    setFindResult({ matches: 0, ordinal: 0 });
  };

  const isPrivate = windowState?.isPrivate ?? false;
  const mac = isMac();
  const canGoBack = activeTab?.canGoBack ?? false;
  const canGoForward = activeTab?.canGoForward ?? false;
  const loading = activeTab?.loading ?? false;

  const groupsForWindow = useMemo(() => {
    const ids = new Set(tabs.map((t) => t.groupId).filter(Boolean));
    return groups.filter((g) => ids.has(g.id));
  }, [tabs, groups]);

  const createGroup = (name?: string) => {
    const label = name?.trim() || `Group ${groups.length + 1}`;
    void fd.groups.create(
      windowId,
      label,
      GROUP_COLORS[groups.length % GROUP_COLORS.length],
      tabs.filter((t) => !t.isPinned).map((t) => t.id),
    );
  };

  const cycleTheme = useCallback(() => {
    const current = resolveThemeId(settings?.themeId);
    const idx = THEMES.findIndex((t) => t.id === current);
    const next = THEMES[(idx + 1) % THEMES.length];
    void fd.settings.set({ themeId: next.id, accentColor: '' }).then((s) => pushToast({ kind: 'info', text: `Theme: ${next.name}` }));
  }, [settings?.themeId, pushToast]);

  const paletteActions = useMemo<PaletteAction[]>(
    () => [
      { id: 'new-tab', label: 'New tab', hint: '⌘T', run: () => void newTab() },
      { id: 'private-window', label: 'New private window', run: () => void fd.window.create({ private: true }) },
      {
        id: 'toggle-bookmarks-bar',
        label: settings?.showBookmarksBar ? 'Hide bookmarks bar' : 'Show bookmarks bar',
        run: () => void fd.settings.set({ showBookmarksBar: !settings?.showBookmarksBar }),
      },
      {
        id: 'sleep-tabs',
        label: 'Sleep inactive tabs',
        run: () =>
          void fd.tabs.sleepAllInactive(windowId || undefined).then((n) => pushToast({ kind: 'info', text: n ? `Slept ${n} tab${n === 1 ? '' : 's'}` : 'All tabs are already active' })),
      },
      { id: 'cycle-theme', label: 'Cycle theme', hint: 'Next of 6', run: cycleTheme },
      { id: 'find-in-page', label: 'Find in page', hint: '⌘F', run: () => setFindOpen(true) },
    ],
    [settings?.showBookmarksBar, newTab, windowId, cycleTheme, pushToast],
  );

  return (
    <div ref={rootRef} className="chrome-root" role="application" aria-label="FeverDream browser controls">
      <TitleBar
        title={activeTab?.title ?? (isPrivate ? 'Private window' : 'New tab')}
        windowId={windowId}
        privateWindow={isPrivate}
      />
      {isPrivate && (
        <div className="private-banner">
          <Lock size={16} strokeWidth={1.5} /> Private window — pages you open here won't be saved to history
        </div>
      )}
      <div className="tabstrip-wrap">
        <TabStrip tabs={tabs} groups={groups} windowId={windowId} isPrivate={isPrivate} onNewTab={() => void newTab()} />
        {groupsForWindow.length > 0 && <GroupBar groups={groupsForWindow} tabs={tabs} />}
      </div>

      <div className="toolbar">
        <div className="toolbar-nav">
          <button className="icon-btn" disabled={!canGoBack} onClick={() => activeTab && void fd.tabs.goBack(activeTab.id)} title="Back" aria-label="Back">
            <ArrowLeft size={16} strokeWidth={1.5} />
          </button>
          <button className="icon-btn" disabled={!canGoForward} onClick={() => activeTab && void fd.tabs.goForward(activeTab.id)} title="Forward" aria-label="Forward">
            <ArrowRight size={16} strokeWidth={1.5} />
          </button>
          {loading ? (
            <button className="icon-btn" onClick={() => activeTab && void fd.tabs.stop(activeTab.id)} title="Stop loading" aria-label="Stop loading">
              <X size={16} strokeWidth={1.5} />
            </button>
          ) : (
            <button className="icon-btn" onClick={() => activeTab && void fd.tabs.reload(activeTab.id)} title="Reload" aria-label="Reload">
              <RotateCw size={16} strokeWidth={1.5} />
            </button>
          )}
          <button
            className="icon-btn"
            onClick={() => {
              playSound('navigate');
              void openUrl(settings?.homepage || 'feverdream://newtab');
            }}
            title="Home"
            aria-label="Home"
          >
            <Home size={16} strokeWidth={1.5} />
          </button>
        </div>

        <div ref={omniboxFocusRef} className="omnibox-wrap">
          <Omnibox tab={activeTab} windowId={windowId} onNavigate={(u) => void openUrl(u)} />
        </div>

        <div className="toolbar-nav">
          <BookmarkStar tab={activeTab} />
          <ExtensionsMenu onManage={() => void openUrl('feverdream://settings#extensions')} />
          <div className="popover-anchor">
            <button className="icon-btn" title="Downloads" aria-label="Downloads" onClick={() => setDownloadOpen((v) => !v)}>
              <Download size={16} strokeWidth={1.5} />
            </button>
            {downloadOpen && <DownloadPanel onClose={() => setDownloadOpen(false)} />}
          </div>
          <button className="icon-btn" title="History" aria-label="History" onClick={() => void openUrl('feverdream://history')}>
            <Clock size={16} strokeWidth={1.5} />
          </button>
          <button className="icon-btn" title="Passwords" aria-label="Passwords" onClick={() => void openUrl('feverdream://passwords')}>
            <KeyRound size={16} strokeWidth={1.5} />
          </button>
          <button className="icon-btn" title="Mods" aria-label="Mods" onClick={() => void openUrl('feverdream://mods')}>
            <Puzzle size={16} strokeWidth={1.5} />
          </button>
          <button className="icon-btn" title="Performance" aria-label="Performance" onClick={() => void openUrl('feverdream://performance')}>
            <Gauge size={16} strokeWidth={1.5} />
          </button>
          <button className="icon-btn" title="Settings" aria-label="Settings" onClick={() => void openUrl('feverdream://settings')}>
            <Settings size={16} strokeWidth={1.5} />
          </button>
        </div>

        <div className="toolbar-right">
          {update?.status === 'downloaded' && (
            <button className="btn primary sm" onClick={() => void fd.app.installUpdate()} title="Restart to install update">
              <RefreshCw size={16} strokeWidth={1.5} /> Update
            </button>
          )}
          <div className="popover-anchor">
            <button
              className={cx('icon-btn', themeOpen && 'active')}
              title="Theme and accent"
              aria-label="Theme and accent"
              aria-expanded={themeOpen}
              onClick={() => {
                setDownloadOpen(false);
                setThemeOpen((v) => !v);
              }}
            >
              <Palette size={16} strokeWidth={1.5} />
            </button>
            {themeOpen && (
              <>
                <div
                  className="tab-menu-backdrop"
                  onClick={() => setThemeOpen(false)}
                />
                <div style={{ position: 'absolute', top: 'calc(100% + 8px)', right: 0, zIndex: 60 }}>
                  <ThemePopover settings={settings} onClose={() => setThemeOpen(false)} />
                </div>
              </>
            )}
          </div>
          <button className="icon-btn" title="Command palette (⌘K)" aria-label="Command palette" onClick={() => setPaletteOpen(true)}>
            <Command size={16} strokeWidth={1.5} />
          </button>
          {!isPrivate && (
            <button className="icon-btn" title="New private window" aria-label="New private window" onClick={() => void fd.window.create({ private: true })}>
              <Lock size={16} strokeWidth={1.5} />
            </button>
          )}
          {tabs.some((t) => t.isSleeping) && (
            <button
              className="icon-btn"
              title="Sleep inactive tabs"
              aria-label="Sleep inactive tabs"
              onClick={() =>
                void fd.tabs.sleepAllInactive(windowId || undefined).then((n) => pushToast({ kind: 'info', text: n ? `Slept ${n} tab${n === 1 ? '' : 's'}` : 'All tabs are already active' }))
              }
            >
              <Moon size={16} strokeWidth={1.5} />
            </button>
          )}
        </div>
      </div>

      {settings?.showBookmarksBar && (
        <div className="bookmarks-bar" role="toolbar" aria-label="Bookmarks bar">
          {bookmarks.slice(0, 30).map((b) => (
            <button key={b.id} className="bookmark-chip" title={`${b.title}\n${b.url}`} onClick={() => void openUrl(b.url)}>
              <Favicon url={b.url} given={b.favicon} size={16} />
              <span>{b.title || displayUrl(b.url)}</span>
            </button>
          ))}
          {bookmarks.length === 0 && (
            <span className="faint" style={{ fontSize: 12, padding: '0 6px' }}>
              Bookmark a page with the star to pin it here.
            </span>
          )}
          <span style={{ flex: 1 }} />
          <button className="bookmark-chip" onClick={() => void openUrl('feverdream://bookmarks')} title="Manage bookmarks">
            <Bookmark size={16} strokeWidth={1.5} /> All bookmarks
          </button>
          <button className="bookmark-chip" onClick={() => setGroupDialog(true)} title="Create a tab group">
            <Plus size={16} strokeWidth={1.5} /> Group tabs
          </button>
        </div>
      )}

      {findOpen && (
        <div className="findbar" role="search">
          <Search size={16} className="faint" strokeWidth={1.5} />
          <input
            ref={findInputRef}
            autoFocus
            placeholder="Find in page"
            value={findQuery}
            onChange={(e) => {
              setFindQuery(e.target.value);
              if (activeTab) void doFind(activeTab.id, e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                if (activeTab && findQuery) void doFind(activeTab.id, findQuery, { findNext: true, forward: !e.shiftKey });
              } else if (e.key === 'Escape') {
                e.preventDefault();
                closeFind();
              }
            }}
          />
          <span className="findbar-count">{findQuery ? (findResult.matches ? `${findResult.ordinal}/${findResult.matches}` : 'No matches') : ''}</span>
          <button className="icon-btn" title="Previous match (Shift+Enter)" aria-label="Previous match" onClick={() => activeTab && findQuery && void doFind(activeTab.id, findQuery, { findNext: true, forward: false })}>
            <ChevronUp size={16} strokeWidth={1.5} />
          </button>
          <button className="icon-btn" title="Next match (Enter)" aria-label="Next match" onClick={() => activeTab && findQuery && void doFind(activeTab.id, findQuery, { findNext: true, forward: true })}>
            <ChevronDown size={16} strokeWidth={1.5} />
          </button>
          <button className="icon-btn" title="Close find bar (Esc)" aria-label="Close find bar" onClick={closeFind}>
            <X size={16} strokeWidth={1.5} />
          </button>
        </div>
      )}

      {groupDialog && (
        <div className="group-dialog-bar">
          <span className="muted" style={{ fontSize: 12 }}>
            New tab group
          </span>
          <input
            className="input input-sm"
            autoFocus
            placeholder="Group name"
            value={groupName}
            onChange={(e) => setGroupName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                createGroup(groupName);
                setGroupName('');
                setGroupDialog(false);
                playSound('toggle');
              } else if (e.key === 'Escape') {
                setGroupDialog(false);
              }
            }}
          />
          <button
            className="btn primary sm"
            onClick={() => {
              createGroup(groupName);
              setGroupName('');
              setGroupDialog(false);
            }}
          >
            Group all tabs
          </button>
          <button className="btn ghost sm" onClick={() => setGroupDialog(false)}>
            Cancel
          </button>
        </div>
      )}

      {permission && <PermissionPrompt key={permission.id} request={permission} onDone={() => setPermissions((q) => dequeuePermission(q, permission.id))} />}

      {capture && (
        <div className="capture-bar" role="dialog" aria-label="Save password">
          <KeyRound size={16} style={{ color: 'var(--fd-accent-ink)' }} strokeWidth={1.5} />
          <div style={{ fontSize: 12.5 }}>
            <div className="capture-title">{capture.action === 'update' ? 'Update saved password?' : 'Save password?'}</div>
            <div className="faint">
              {capture.username || '(no username)'} for {capture.origin}
            </div>
          </div>
          <button
            className="btn primary sm"
            onClick={() => {
              const c = capture;
              setCapture(null);
              void fd.vault
                .addEntry({ title: c.title || c.origin, username: c.username, password: c.password, url: c.origin })
                .then(() => pushToast({ kind: 'success', text: 'Password saved to vault' }))
                .catch((err) => pushToast({ kind: 'error', text: `Vault: ${(err as Error).message}` }));
            }}
          >
            Save
          </button>
          <button className="btn ghost sm" onClick={() => setCapture(null)}>
            Not now
          </button>
        </div>
      )}

      {paletteOpen && (
        <CommandPalette
          actions={paletteActions}
          currentThemeId={resolveThemeId(settings?.themeId)}
          onTheme={(id) => void fd.settings.set({ themeId: id, accentColor: '' })}
          onNavigate={(url) => void openUrl(url)}
          onClose={() => setPaletteOpen(false)}
        />
      )}

      <ToastStack toasts={toasts} onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))} />
    </div>
  );
}
