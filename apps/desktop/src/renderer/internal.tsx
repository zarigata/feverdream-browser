import { createRoot } from 'react-dom/client';
import { useEffect, useState } from 'react';
import './styles/base.css';
import type { Settings } from '@shared/types';
import { applyActiveModTheme, applyTheme, fd } from './lib/fd';
import { NewTabPage } from './pages/NewTab';
import { SettingsPage } from './pages/Settings';
import { HistoryPage } from './pages/History';
import { BookmarksPage } from './pages/Bookmarks';
import { DownloadsPage } from './pages/Downloads';
import { PasswordsPage } from './pages/Passwords';
import { ModsPage } from './pages/Mods';
import { PerformancePage } from './pages/Performance';
import { AboutPage, ErrorPage, ImportPage, LicensesPage, PrivacyPage, ShortcutsPage, UnknownPage } from './pages/Misc';

function usePage(): { page: string; sub: string } {
  const parse = () => {
    // Tabs load internal pages via the shell document:
    //   feverdream://internal/index.internal.html?url=feverdream%3A%2F%2Fsettings&windowId=…
    // Parse the logical page from the `url` param when present.
    const logical = new URLSearchParams(location.search).get('url');
    const raw = logical && /^feverdream:\/\//i.test(logical) ? logical : location.href;
    const m = raw.match(/^feverdream:\/\/([^/?#]+)(\/[^?#]*)?/);
    return { page: (m?.[1] ?? 'newtab').toLowerCase(), sub: m?.[2] ?? '/' };
  };
  const [loc, setLoc] = useState(parse);
  useEffect(() => {
    const onHash = () => setLoc(parse());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  return loc;
}

function InternalRoot() {
  const { page, sub } = usePage();

  useEffect(() => {
    // Apply theme (plus active mod tokens) and keep in sync with settings/mods.
    let alive = true;
    let activeModId: string | null = null;
    const sync = (s: Settings) => {
      if (!alive) return;
      applyTheme(s);
      activeModId = s.activeModId ?? null;
      void applyActiveModTheme(activeModId);
    };
    fd.settings
      .get()
      .then((s) => sync(s))
      .catch(() => undefined);
    const off = fd.settings.onChanged(sync);
    const offMods = fd.mods.onChanged(() => {
      if (alive) void applyActiveModTheme(activeModId);
    });
    return () => {
      alive = false;
      off();
      offMods();
    };
  }, []);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [page, sub]);

  switch (page) {
    case 'newtab':
      return <NewTabPage />;
    case 'settings':
      return <SettingsPage />;
    case 'history':
      return <HistoryPage />;
    case 'bookmarks':
      return <BookmarksPage />;
    case 'downloads':
      return <DownloadsPage />;
    case 'passwords':
      return <PasswordsPage />;
    case 'mods':
      return <ModsPage />;
    case 'performance':
      return <PerformancePage />;
    case 'about':
      return <AboutPage />;
    case 'privacy':
      return <PrivacyPage />;
    case 'shortcuts':
      return <ShortcutsPage />;
    case 'import':
      return <ImportPage />;
    case 'licenses':
      return <LicensesPage />;
    case 'error':
      return <ErrorPage />;
    default:
      return <UnknownPage page={page} />;
  }
}

createRoot(document.getElementById('root')!).render(<InternalRoot />);
