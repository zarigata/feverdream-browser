// Central state hook for the chrome renderer: tabs, settings, groups, active
// window info, media hub and bookmark updates.
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { MediaInfo, Settings, TabGroup, TabState, WindowState } from '@shared/types';
import { fd, getWindowIdParam } from '../lib/fd';

export function useBrowserState() {
  const windowId = useMemo(() => getWindowIdParam(), []);
  const [windowState, setWindowState] = useState<WindowState | null>(null);
  const [tabs, setTabs] = useState<TabState[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [groups, setGroups] = useState<TabGroup[]>([]);
  const [media, setMedia] = useState<MediaInfo[]>([]);
  const [bookmarksVersion, setBookmarksVersion] = useState(0);

  const sortTabs = useCallback((list: TabState[]) => {
    const pinned = list.filter((t) => t.isPinned);
    const rest = list.filter((t) => !t.isPinned);
    return [...pinned, ...rest];
  }, []);

  useEffect(() => {
    let alive = true;
    const wid = windowId || undefined;
    Promise.all([fd.tabs.list(wid), fd.settings.get(), fd.groups.list(), fd.window.state(wid), fd.media.list()])
      .then(([t, s, g, w, m]) => {
        if (!alive) return;
        setTabs(sortTabs(t));
        setSettings(s);
        setGroups(g);
        setWindowState(w);
        setMedia(m);
      })
      .catch((err) => console.error('[chrome] init failed', err));
    return () => {
      alive = false;
    };
  }, [windowId, sortTabs]);

  useEffect(() => {
    const inThisWindow = (wid: string | undefined) => !windowId || !wid || wid === windowId;
    const offs: (() => void)[] = [];
    offs.push(
      fd.tabs.onCreated((tab) => {
        if (!inThisWindow(tab.windowId)) return;
        setTabs((prev) => (prev.some((t) => t.id === tab.id) ? prev : sortTabs([...prev, tab])));
      }),
    );
    offs.push(
      fd.tabs.onClosed((ev) => {
        if (!inThisWindow(ev.windowId)) return;
        setTabs((prev) => prev.filter((t) => t.id !== ev.tabId));
      }),
    );
    offs.push(
      fd.tabs.onStateChanged((tab) => {
        if (!inThisWindow(tab.windowId)) return;
        setTabs((prev) => {
          const exists = prev.some((t) => t.id === tab.id);
          if (!exists) return sortTabs([...prev, tab]);
          return prev.map((t) => (t.id === tab.id ? { ...t, ...tab } : t));
        });
      }),
    );
    offs.push(
      fd.tabs.onActivated((ev) => {
        if (!inThisWindow(ev.windowId)) return;
        setTabs((prev) => prev.map((t) => ({ ...t, isActive: t.id === ev.tabId })));
      }),
    );
    offs.push(
      fd.tabs.onMoved((ev) => {
        if (!inThisWindow(ev.windowId)) return;
        setTabs((prev) => {
          const byId = new Map(prev.map((t) => [t.id, t]));
          const ordered = ev.tabIds.map((id) => byId.get(id)).filter((t): t is TabState => !!t);
          // Main's list is authoritative: tabs missing from it moved to another window.
          return ordered.length === ev.tabIds.length ? ordered : prev;
        });
      }),
    );
    offs.push(
      fd.window.onStateChanged((st) => {
        if (st.id === windowId || !windowId) setWindowState(st);
      }),
    );
    offs.push(fd.settings.onChanged((s) => setSettings(s)));
    offs.push(fd.groups.onChanged((g) => setGroups(g)));
    offs.push(fd.media.onChanged((m) => setMedia(m)));
    offs.push(fd.bookmarks.onChanged(() => setBookmarksVersion((v) => v + 1)));
    return () => offs.forEach((off) => off());
  }, [windowId, sortTabs]);

  // Keep pinned tabs sorted at the front after pin toggles.
  useEffect(() => {
    setTabs((prev) => {
      const pinned = prev.filter((t) => t.isPinned);
      const rest = prev.filter((t) => !t.isPinned);
      const next = [...pinned, ...rest];
      const same = next.every((t, i) => t.id === prev[i]?.id);
      return same ? prev : next;
    });
  }, [tabs]);

  const activeTab = useMemo(() => tabs.find((t) => t.isActive) ?? null, [tabs]);

  return {
    windowId,
    windowState,
    tabs,
    setTabs,
    activeTab,
    settings,
    groups,
    setGroups,
    media,
    bookmarksVersion,
    refreshTabs: () => fd.tabs.list(windowId || undefined).then((t) => setTabs(t)),
  };
}
