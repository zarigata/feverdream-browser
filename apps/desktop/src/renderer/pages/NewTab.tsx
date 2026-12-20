import { useEffect, useRef, useState } from 'react';
import {
  Search,
  Plus,
  X,
  Globe,
  Youtube,
  Github,
  MessageCircle,
  Twitch,
  Twitter,
  Mail,
  MapPin,
  Calendar,
  Music2,
  Shield,
  Clock,
  Download as DownloadIcon,
  KeyRound,
  Palette,
  History as HistoryIcon,
  Bookmark as BookmarkIcon,
  Settings as SettingsIcon,
  CornerDownLeft,
} from 'lucide-react';
import type { NewTabShortcut, TabState } from '@shared/types';
import { fd, timeAgo } from '../lib/fd';
import { InlineToast, useInlineToast } from './shared';

const SUGGESTED = [
  { title: 'YouTube', url: 'https://www.youtube.com' },
  { title: 'GitHub', url: 'https://github.com' },
  { title: 'Reddit', url: 'https://www.reddit.com' },
  { title: 'Gmail', url: 'https://mail.google.com' },
  { title: 'X', url: 'https://x.com' },
  { title: 'Twitch', url: 'https://www.twitch.tv' },
  { title: 'Wikipedia', url: 'https://www.wikipedia.org' },
  { title: 'Google Drive', url: 'https://drive.google.com' },
];

function iconFor(url: string, title: string, given: string | null) {
  if (given && /^(https?:|data:)/.test(given)) return <img src={given} alt="" width={20} height={20} style={{ borderRadius: 4 }} />;
  const key = (title + ' ' + url).toLowerCase();
  const Icon = key.includes('youtube')
    ? Youtube
    : key.includes('github')
      ? Github
      : key.includes('reddit')
        ? MessageCircle
        : key.includes('twitch')
          ? Twitch
          : key.includes('x.com') || key.includes('twitter')
            ? Twitter
            : key.includes('mail')
              ? Mail
              : key.includes('maps')
                ? MapPin
                : key.includes('calendar')
                  ? Calendar
                  : key.includes('spotify') || key.includes('music')
                    ? Music2
                    : Globe;
  return <Icon size={18} strokeWidth={1.5} />;
}

export function NewTabPage() {
  const [query, setQuery] = useState('');
  const [shortcuts, setShortcuts] = useState<NewTabShortcut[]>([]);
  const [suggestions, setSuggestions] = useState<{ kind: string; title: string; url: string }[]>([]);
  const [recent, setRecent] = useState<{ id: string; title: string; url: string; visitedAt: number }[]>([]);
  const [blockedSession, setBlockedSession] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [selected, setSelected] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const { toast, show } = useInlineToast();

  useEffect(() => {
    let alive = true;
    fd.newTab
      .shortcuts()
      .then((s) => alive && setShortcuts(s))
      .catch(() => undefined);
    const loadRecent = () =>
      fd.history
        .list({ limit: 6 })
        .then((h) => alive && setRecent(h))
        .catch(() => undefined);
    void loadRecent();
    const offHistory = fd.history.onChanged(() => void loadRecent());
    const loadTabs = () =>
      fd.tabs
        .list()
        .then((tabs: TabState[]) => {
          if (!alive) return;
          const total = tabs.reduce((sum, t) => sum + (t.blockedCount || 0), 0);
          setBlockedSession(total);
        })
        .catch(() => undefined);
    void loadTabs();
    const offTabs = fd.tabs.onCountersChanged(() => void loadTabs());
    return () => {
      alive = false;
      offHistory();
      offTabs();
    };
  }, []);

  useEffect(() => {
    setSelected(0);
  }, [suggestions]);

  const go = async (raw: string) => {
    const q = raw.trim();
    if (!q) return;
    if (/^feverdream:\/\//i.test(q)) {
      await fd.tabs.create({ url: q });
      return;
    }
    if (/^(https?|file|about|data|view-source):/i.test(q)) {
      await fd.tabs.create({ url: q });
      return;
    }
    if (/^[a-zA-Z0-9-]+(\.[a-zA-Z]{2,})(\/|\?|#|:\d+|$)/.test(q) || /^localhost(:\d+)?(\/|$)/.test(q)) {
      await fd.tabs.create({ url: `https://${q}` });
      return;
    }
    const r = await fd.address.resolve(q);
    await fd.tabs.create({ url: r.url });
  };

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setSuggestions([]);
      return;
    }
    let alive = true;
    const t = setTimeout(() => {
      fd.address
        .suggest(q)
        .then((s) => alive && setSuggestions(s.slice(0, 7)))
        .catch(() => undefined);
    }, 80);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [query]);

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelected((i) => Math.min(suggestions.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelected((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const s = suggestions[selected];
      void go(s ? s.url : query);
    } else if (e.key === 'Escape') {
      setQuery('');
      setSuggestions([]);
    }
  };

  const addShortcut = async () => {
    let url = newUrl.trim();
    if (!url) return;
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
    const title = newTitle.trim() || new URL(url).hostname.replace(/^www\./, '');
    const s = await fd.newTab.addShortcut({ title, url });
    setShortcuts((prev) => [...prev, s]);
    setNewTitle('');
    setNewUrl('');
    setAdding(false);
    show(`Added ${title} to shortcuts`);
  };

  const addSuggested = async (s: { title: string; url: string }) => {
    if (shortcuts.some((x) => x.url === s.url)) return;
    const created = await fd.newTab.addShortcut(s);
    setShortcuts((prev) => [...prev, created]);
    show(`Added ${s.title}`);
  };

  return (
    <div className="newtab">
      <div className="newtab-mark">
        FeverDream <span>private browser</span>
      </div>

      <div className="newtab-search-wrap">
        <div className="newtab-search">
          <Search size={18} className="faint" strokeWidth={1.5} />
          <input
            ref={inputRef}
            autoFocus
            placeholder="Search the web or enter an address"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
            aria-label="Search or enter address"
          />
          <button className="btn primary sm" onClick={() => void go(query)} disabled={!query.trim()}>
            Go
          </button>
        </div>
        {suggestions.length > 0 && (
          <div className="suggestions newtab-suggestions" role="listbox">
            {suggestions.map((s, i) => (
              <button
                key={`${s.kind}-${s.url}-${i}`}
                className={`suggestion ${i === selected ? 'selected' : ''}`}
                role="option"
                aria-selected={i === selected}
                onMouseEnter={() => setSelected(i)}
                onClick={() => void go(s.url)}
              >
                <span className="suggestion-icon">
                  {s.kind === 'search' ? <Search size={16} strokeWidth={1.5} /> : s.kind === 'history' ? <HistoryIcon size={16} strokeWidth={1.5} /> : s.kind === 'bookmark' ? <BookmarkIcon size={16} strokeWidth={1.5} /> : <Globe size={16} strokeWidth={1.5} />}
                </span>
                <span className="suggestion-text">{s.kind === 'search' ? `Search “${s.title}”` : s.title || s.url}</span>
                <span className="suggestion-kind">{s.kind === 'open-tab' ? 'tab' : s.kind === 'search' ? 'web' : s.kind}</span>
              </button>
            ))}
            <div className="suggestions-footer">
              <span>
                <span className="kbd">↑↓</span> navigate
              </span>
              <span>
                <span className="kbd">↵</span> open
              </span>
              <span className="spacer" />
              <span className="kind">
                <CornerDownLeft size={16} strokeWidth={1.5} /> {suggestions[selected]?.kind ?? 'query'}
              </span>
            </div>
          </div>
        )}
      </div>

      <div className="shortcuts">
        {shortcuts.map((s) => (
          <a
            key={s.id}
            className="shortcut"
            href={s.url}
            onClick={(e) => {
              e.preventDefault();
              void go(s.url);
            }}
          >
            <span className="shortcut-icon">{iconFor(s.url, s.title, s.icon)}</span>
            <span className="shortcut-name">{s.title}</span>
            <button
              className="shortcut-del"
              title="Remove shortcut"
              aria-label={`Remove ${s.title}`}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                void fd.newTab.removeShortcut(s.id).then(() => setShortcuts((prev) => prev.filter((x) => x.id !== s.id)));
              }}
            >
              <X size={16} strokeWidth={1.5} />
            </button>
          </a>
        ))}
        <button className="shortcut" onClick={() => setAdding((v) => !v)} title="Add shortcut">
          <span className="shortcut-icon">
            <Plus size={18} strokeWidth={1.5} />
          </span>
          <span className="shortcut-name">Add</span>
        </button>
      </div>

      {adding && (
        <div className="newtab-add">
          <div className="row wrap">
            <input className="input" style={{ flex: '1 1 140px' }} placeholder="Title" value={newTitle} onChange={(e) => setNewTitle(e.target.value)} autoFocus />
            <input
              className="input"
              style={{ flex: '2 1 220px' }}
              placeholder="https://example.com"
              value={newUrl}
              onChange={(e) => setNewUrl(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void addShortcut()}
            />
            <button className="btn primary" disabled={!newUrl.trim()} onClick={() => void addShortcut()}>
              Add
            </button>
            <button className="btn ghost" onClick={() => setAdding(false)}>
              Cancel
            </button>
          </div>
          <div className="divider" />
          <div className="faint" style={{ fontSize: 11.5, marginBottom: 8 }}>
            Suggestions
          </div>
          <div className="row wrap" style={{ gap: 6 }}>
            {SUGGESTED.map((s) => (
              <button key={s.url} className="btn sm" onClick={() => void addSuggested(s)} disabled={shortcuts.some((x) => x.url === s.url)}>
                <Plus size={16} strokeWidth={1.5} /> {s.title}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="newtab-columns">
        {recent.length > 0 && (
          <section className="newtab-section" aria-label="Recent history">
            <div className="newtab-section-title">
              <Clock size={16} strokeWidth={1.5} /> Recent
            </div>
            <div className="recent-list">
              {recent.map((h) => (
                <button key={h.id} className="recent-row" onClick={() => void go(h.url)} title={h.url}>
                  <span className="recent-icon">
                    <Globe size={16} strokeWidth={1.5} />
                  </span>
                  <span className="recent-title">{h.title || h.url}</span>
                  <span className="recent-time">{timeAgo(h.visitedAt)}</span>
                </button>
              ))}
            </div>
          </section>
        )}

        <section className="newtab-section shield-summary" aria-label="Shields">
          <div className="newtab-section-title">
            <Shield size={16} strokeWidth={1.5} /> Shields
          </div>
          <div className="shield-summary-body">
            <div className="ledger-total" style={{ marginBottom: 8 }}>
              <span className="ledger-total-value">{blockedSession === null ? '—' : blockedSession}</span>
              <span className="ledger-total-label">requests blocked across open tabs</span>
            </div>
            <div className="meter" aria-hidden="true">
              <span style={{ width: `${Math.min(100, ((blockedSession ?? 0) / Math.max(50, blockedSession ?? 0)) * 100)}%` }} />
            </div>
            <div className="faint" style={{ fontSize: 11.5, marginTop: 8 }}>
              Filter lists run locally. Nothing is sent to a server.
            </div>
          </div>
        </section>
      </div>

      <div className="newtab-footer">
        <a href="feverdream://history" onClick={(e) => { e.preventDefault(); void go('feverdream://history'); }}>
          <HistoryIcon size={16} strokeWidth={1.5} /> History
        </a>
        <a href="feverdream://bookmarks" onClick={(e) => { e.preventDefault(); void go('feverdream://bookmarks'); }}>
          <BookmarkIcon size={16} strokeWidth={1.5} /> Bookmarks
        </a>
        <a href="feverdream://downloads" onClick={(e) => { e.preventDefault(); void go('feverdream://downloads'); }}>
          <DownloadIcon size={16} strokeWidth={1.5} /> Downloads
        </a>
        <a href="feverdream://passwords" onClick={(e) => { e.preventDefault(); void go('feverdream://passwords'); }}>
          <KeyRound size={16} strokeWidth={1.5} /> Passwords
        </a>
        <a href="feverdream://mods" onClick={(e) => { e.preventDefault(); void go('feverdream://mods'); }}>
          <Palette size={16} strokeWidth={1.5} /> Mods
        </a>
        <a href="feverdream://settings" onClick={(e) => { e.preventDefault(); void go('feverdream://settings'); }}>
          <SettingsIcon size={16} strokeWidth={1.5} /> Settings
        </a>
      </div>
      <InlineToast toast={toast} />
    </div>
  );
}
