import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  FilePlus,
  Lock,
  Bookmark,
  Snowflake,
  Palette,
  SearchCheck,
  Home,
  History as HistoryIcon,
  Download,
  KeyRound,
  Puzzle,
  Gauge,
  Settings,
  Info,
  Keyboard,
  CornerDownLeft,
  type LucideIcon,
} from 'lucide-react';
import { THEMES } from '../lib/themes';
import { cx } from '../lib/fd';

export interface PaletteAction {
  id: string;
  label: string;
  hint?: string;
  run: () => void;
}

interface Props {
  actions: PaletteAction[];
  currentThemeId: string;
  onTheme: (themeId: string) => void;
  onNavigate: (url: string) => void;
  onClose: () => void;
}

interface Entry {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon: LucideIcon;
  run: () => void;
}

const PAGES: { label: string; url: string; icon: LucideIcon }[] = [
  { label: 'New tab', url: 'feverdream://newtab', icon: Home },
  { label: 'History', url: 'feverdream://history', icon: HistoryIcon },
  { label: 'Bookmarks', url: 'feverdream://bookmarks', icon: Bookmark },
  { label: 'Downloads', url: 'feverdream://downloads', icon: Download },
  { label: 'Passwords', url: 'feverdream://passwords', icon: KeyRound },
  { label: 'Mods', url: 'feverdream://mods', icon: Puzzle },
  { label: 'Performance', url: 'feverdream://performance', icon: Gauge },
  { label: 'Settings', url: 'feverdream://settings', icon: Settings },
  { label: 'About', url: 'feverdream://about', icon: Info },
  { label: 'Keyboard shortcuts', url: 'feverdream://shortcuts', icon: Keyboard },
];

const ICONS: Record<string, LucideIcon> = {
  'new-tab': FilePlus,
  'private-window': Lock,
  'toggle-bookmarks-bar': Bookmark,
  'sleep-tabs': Snowflake,
  'cycle-theme': Palette,
  'find-in-page': SearchCheck,
};

/** Simple subsequence fuzzy match; returns score (higher is better) or -1. */
function fuzzy(query: string, text: string): number {
  const q = query.toLowerCase().trim();
  if (!q) return 0;
  const t = text.toLowerCase();
  const direct = t.indexOf(q);
  if (direct >= 0) return 1000 - direct;
  let ti = 0;
  let score = 0;
  let streak = 0;
  for (const ch of q) {
    const found = t.indexOf(ch, ti);
    if (found < 0) return -1;
    streak = found === ti ? streak + 1 : 0;
    score += 10 + streak * 4 - Math.min(6, found - ti);
    ti = found + 1;
  }
  return score;
}

export function CommandPalette({ actions, currentThemeId, onTheme, onNavigate, onClose }: Props) {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const entries = useMemo<Entry[]>(() => {
    const pageEntries: Entry[] = PAGES.map((p) => ({
      id: `page:${p.url}`,
      group: 'Pages',
      label: p.label,
      hint: p.url.replace('feverdream://', 'feverdream://'),
      icon: p.icon,
      run: () => {
        onClose();
        onNavigate(p.url);
      },
    }));
    const actionEntries: Entry[] = actions.map((a) => ({
      id: `action:${a.id}`,
      group: 'Actions',
      label: a.label,
      hint: a.hint,
      icon: ICONS[a.id] ?? Palette,
      run: () => {
        onClose();
        a.run();
      },
    }));
    const themeEntries: Entry[] = THEMES.map((t) => ({
      id: `theme:${t.id}`,
      group: 'Themes',
      label: t.name,
      hint: t.id === currentThemeId ? 'current' : t.summary,
      icon: Palette,
      run: () => {
        onTheme(t.id);
        onClose();
      },
    }));
    return [...pageEntries, ...actionEntries, ...themeEntries];
  }, [actions, currentThemeId, onClose, onNavigate, onTheme]);

  const results = useMemo(() => {
    const q = query.trim();
    if (!q) return entries;
    return entries
      .map((e) => ({ e, score: Math.max(fuzzy(q, e.label), fuzzy(q, `${e.group} ${e.label} ${e.hint ?? ''}`) * 0.6) }))
      .filter((x) => x.score >= 0)
      .sort((a, b) => b.score - a.score)
      .map((x) => x.e);
  }, [entries, query]);

  useEffect(() => {
    setSelected(0);
  }, [query]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const move = (delta: number) => {
    if (!results.length) return;
    setSelected((i) => (i + delta + results.length) % results.length);
  };

  const runSelected = () => {
    const entry = results[selected];
    if (entry) entry.run();
  };

  let lastGroup = '';
  return (
    <div
      className="cmd-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="cmd-palette"
        role="dialog"
        aria-label="Command palette"
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            move(1);
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            move(-1);
          } else if (e.key === 'Enter') {
            e.preventDefault();
            runSelected();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            onClose();
          }
        }}
      >
        <div className="cmd-input-row">
          <Search size={16} strokeWidth={1.5} />
          <input
            ref={inputRef}
            value={query}
            placeholder="Search pages, actions and themes"
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search commands"
            spellCheck={false}
            autoComplete="off"
          />
          <span className="kbd">Esc</span>
        </div>
        <div className="cmd-list" role="listbox">
          {results.length === 0 ? (
            <div className="empty" style={{ padding: '28px 12px' }}>
              No matching commands
            </div>
          ) : (
            results.map((e, i) => {
              const Icon = e.icon;
              const showGroup = e.group !== lastGroup;
              lastGroup = e.group;
              return (
                <div key={e.id}>
                  {showGroup && <div className="cmd-group">{e.group}</div>}
                  <button
                    className={cx('cmd-item', i === selected && 'selected')}
                    role="option"
                    aria-selected={i === selected}
                    onMouseEnter={() => setSelected(i)}
                    onClick={() => e.run()}
                  >
                    <span className="cmd-item-icon">
                      <Icon size={16} strokeWidth={1.5} />
                    </span>
                    <span>{e.label}</span>
                    {e.hint && <span className="cmd-item-hint">{e.hint}</span>}
                    {i === selected && (
                      <span className="cmd-item-hint" style={{ marginLeft: e.hint ? 8 : 'auto', display: 'inline-flex' }}>
                        <CornerDownLeft size={16} strokeWidth={1.5} />
                      </span>
                    )}
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
