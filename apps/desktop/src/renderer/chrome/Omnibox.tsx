import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Search, History, Bookmark, Globe, Lock, AlertTriangle, ShieldAlert, Shield, Star, CornerDownLeft } from 'lucide-react';
import type { AddressSuggestion } from '@shared/ipc';
import type { ShieldCounters, TabState } from '@shared/types';
import { cx, fd, playSound } from '../lib/fd';
import { resolveAddress } from '../../shared/url';
import { Favicon } from './Favicon';
import { ShieldPanel } from './ShieldPanel';

interface Props {
  tab: TabState | null;
  windowId: string;
  onNavigate: (url: string) => void;
}

const EMPTY_COUNTERS: ShieldCounters = { ads: 0, trackers: 0, scripts: 0, fingerprints: 0, httpsUpgrades: 0, total: 0 };

export function Omnibox({ tab, windowId, onNavigate }: Props) {
  const [text, setText] = useState('');
  const [focused, setFocused] = useState(false);
  const [suggestions, setSuggestions] = useState<AddressSuggestion[]>([]);
  const [selected, setSelected] = useState(0);
  const [shieldOpen, setShieldOpen] = useState(false);
  const [counters, setCounters] = useState<ShieldCounters>(EMPTY_COUNTERS);
  const [enabled, setEnabled] = useState(true);
  const inputRef = useRef<HTMLInputElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const lastTabId = useRef<string | null>(null);
  const dirty = useRef(false);

  const url = tab?.url ?? '';
  const tabId = tab?.id ?? '';

  useEffect(() => {
    if (lastTabId.current !== (tab?.id ?? null)) {
      lastTabId.current = tab?.id ?? null;
      dirty.current = false;
      setText(url.startsWith('feverdream://newtab') ? '' : url);
      setSuggestions([]);
      setShieldOpen(false);
      return;
    }
    if (!dirty.current && !focused && !url.startsWith('feverdream://newtab')) {
      setText(url);
    }
  }, [tab?.id, url, focused]);

  useEffect(() => {
    let alive = true;
    setCounters(EMPTY_COUNTERS);
    setEnabled(true);
    if (!tabId) return;
    fd.shields
      .report(tabId)
      .then((c) => alive && c && setCounters(c))
      .catch(() => undefined);
    try {
      const origin = new URL(url).origin;
      if (!origin.startsWith('feverdream:')) {
        fd.shields
          .siteReport(origin)
          .then((r) => alive && setEnabled(r.enabled))
          .catch(() => undefined);
      }
    } catch {
      /* ignore */
    }
    return () => {
      alive = false;
    };
  }, [tabId, url]);

  useEffect(() => {
    const offCounters = fd.tabs.onCountersChanged((ev) => {
      if (ev.tabId === tabId) setCounters(ev.counters);
    });
    const offShields = fd.shields.onChanged((ev) => {
      try {
        if (new URL(url).origin === ev.origin) setEnabled(ev.report.enabled);
      } catch {
        /* ignore */
      }
    });
    return () => {
      offCounters();
      offShields();
    };
  }, [tabId, url]);

  useEffect(() => {
    if (!focused) return;
    const q = text.trim();
    if (!q || q === url) {
      setSuggestions([]);
      return;
    }
    let alive = true;
    const t = setTimeout(() => {
      fd.address
        .suggest(q)
        .then((s) => {
          if (!alive) return;
          setSuggestions(s.slice(0, 9));
          setSelected(0);
        })
        .catch(() => undefined);
    }, 70);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [text, focused, url]);

  useEffect(() => {
    return fd.ui.onCommand((cmd) => {
      if (cmd.cmd === 'focus-omnibox') {
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    });
  }, []);

  const commit = (value?: string) => {
    const query = (value ?? text).trim();
    if (!query) return;
    playSound('navigate');
    dirty.current = false;
    inputRef.current?.blur();
    setSuggestions([]);
    // Single source of truth: resolveAddress validates bounds (IPv4 octets,
    // port range) and never returns file:/javascript:/vbscript:. The main
    // process also sanitizes on navigation (url-policy), but doing it here
    // keeps a blocked scheme from ever reaching the tab.
    void fd.address
      .resolve(query)
      .then((r) => onNavigate(r.url))
      .catch(() => onNavigate(resolveAddress(query).url));
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (suggestions.length) setSelected((i) => Math.min(suggestions.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (suggestions.length) setSelected((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (suggestions[selected]) commit(suggestions[selected].url);
      else commit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      dirty.current = false;
      setText(url.startsWith('feverdream://newtab') ? '' : url);
      setSuggestions([]);
      inputRef.current?.blur();
    }
  };

  useEffect(() => {
    if (!shieldOpen) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        const t = e.target as HTMLElement;
        if (!t.closest('.popover-anchor')) setShieldOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [shieldOpen]);

  const internal = url.startsWith('feverdream://');
  const secure = url.startsWith('https://') || internal;
  const insecure = url.startsWith('http://');
  const blocked = counters.ads + counters.trackers + counters.fingerprints;
  const display = blocked > 0 ? blocked : counters.total;
  const shieldsOn = enabled;

  return (
    <div className="omnibox-row">
      <div className="omnibox" ref={wrapRef}>
        <span
          className={cx('security-icon', internal ? 'internal' : secure ? 'secure' : insecure ? 'insecure' : 'unknown')}
          title={internal ? 'FeverDream page' : secure ? 'Connection is secure' : insecure ? 'Not secure — HTTP' : 'Address'}
        >
          {internal ? <Shield size={16} strokeWidth={1.5} /> : secure ? <Lock size={16} strokeWidth={1.5} /> : insecure ? <AlertTriangle size={16} strokeWidth={1.5} /> : <Globe size={16} strokeWidth={1.5} />}
        </span>
        <input
          ref={inputRef}
          value={text}
          spellCheck={false}
          autoComplete="off"
          placeholder={url.startsWith('feverdream://newtab') || !url ? 'Search the web or enter an address' : 'Search or enter address'}
          onChange={(e) => {
            dirty.current = true;
            setText(e.target.value);
          }}
          onFocus={(e) => {
            setFocused(true);
            e.currentTarget.select();
          }}
          onBlur={() => {
            setTimeout(() => {
              setFocused(false);
              setSuggestions([]);
              dirty.current = false;
              if (!url.startsWith('feverdream://newtab')) setText(url);
            }, 140);
          }}
          onKeyDown={onKeyDown}
          aria-label="Address and search bar"
        />
        {focused && suggestions.length > 0 && (
          <div className="suggestions" role="listbox">
            {suggestions.map((s, i) => (
              <button
                key={`${s.kind}-${s.url}-${i}`}
                className={cx('suggestion', i === selected && 'selected')}
                role="option"
                aria-selected={i === selected}
                onMouseDown={(e) => {
                  e.preventDefault();
                  commit(s.url);
                }}
                onMouseEnter={() => setSelected(i)}
              >
                <span className="suggestion-icon">
                  {s.kind === 'search' ? (
                    <Search size={16} strokeWidth={1.5} />
                  ) : s.kind === 'history' ? (
                    <History size={16} strokeWidth={1.5} />
                  ) : s.kind === 'bookmark' ? (
                    <Bookmark size={16} strokeWidth={1.5} />
                  ) : s.kind === 'open-tab' ? (
                    <Globe size={16} strokeWidth={1.5} />
                  ) : (
                    <Favicon url={s.url} given={s.favicon} size={16} fallback={Globe} />
                  )}
                </span>
                <span className="suggestion-text">{s.kind === 'search' ? `Search “${s.title}”` : s.title || s.url}</span>
                {s.kind !== 'search' && <span className="suggestion-sub">{s.url.startsWith('feverdream://') ? s.url : s.url.replace(/^https?:\/\//, '')}</span>}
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
              <span>
                <span className="kbd">Esc</span> dismiss
              </span>
              <span className="spacer" />
              <span className="kind">
                <CornerDownLeft size={16} strokeWidth={1.5} /> {suggestions[selected]?.kind ?? 'query'}
              </span>
            </div>
          </div>
        )}
      </div>

      <div className="popover-anchor">
        <button
          className={cx('shield-pill', !shieldsOn && 'off', shieldsOn && display > 0 && 'has-count')}
          onClick={() => setShieldOpen((v) => !v)}
          title="FeverDream Shields"
          aria-label="Shields for this site"
          aria-expanded={shieldOpen}
        >
          {shieldsOn ? <Shield size={16} strokeWidth={1.5} /> : <ShieldAlert size={16} strokeWidth={1.5} />}
          {shieldsOn ? display : 'Off'}
        </button>
        {shieldOpen && tab && <ShieldPanel tab={tab} windowId={windowId} onClose={() => setShieldOpen(false)} onNavigate={onNavigate} />}
      </div>
    </div>
  );
}

export function BookmarkStar({ tab }: { tab: TabState | null }) {
  const [bookmarked, setBookmarked] = useState(false);
  const url = tab?.url ?? '';
  useEffect(() => {
    let alive = true;
    if (!url || url.startsWith('feverdream://') || url === 'about:blank') {
      setBookmarked(false);
      return;
    }
    // Re-check on every bookmarks change: Ctrl+D, the Bookmarks page, the bar or sync
    // can add/remove this URL without going through this button.
    let seq = 0;
    const refresh = () => {
      const mine = ++seq;
      fd.bookmarks
        .isBookmarked(url)
        .then((b) => alive && mine === seq && setBookmarked(!!b))
        .catch(() => undefined);
    };
    refresh();
    const off = fd.bookmarks.onChanged(refresh);
    return () => {
      alive = false;
      off();
      setBookmarked(false);
    };
  }, [url]);
  if (!tab || !url || url.startsWith('feverdream://') || url === 'about:blank') return null;
  return (
    <button
      className={cx('icon-btn', bookmarked && 'active')}
      title={bookmarked ? 'Remove bookmark' : 'Bookmark this page'}
      aria-label={bookmarked ? 'Remove bookmark' : 'Bookmark this page'}
      onClick={() => {
        playSound('toggle');
        void fd.bookmarks.toggleForTab(tab.id);
      }}
    >
      <Star size={16} strokeWidth={1.5} fill={bookmarked ? 'currentColor' : 'none'} />
    </button>
  );
}
