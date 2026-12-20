import { useEffect, useMemo, useState } from 'react';
import { Search, Trash2, X, Clock, ExternalLink } from 'lucide-react';
import type { HistoryEntry } from '@shared/types';
import { fd, formatDate, timeAgo } from '../lib/fd';
import { BackForward, InlineToast, useInlineToast } from './shared';

export function HistoryPage() {
  const [entries, setEntries] = useState<HistoryEntry[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const { toast, show } = useInlineToast();

  const load = async () => {
    setLoading(true);
    try {
      const list = query.trim() ? await fd.history.search(query.trim(), 500) : await fd.history.list({ limit: 500 });
      setEntries(list);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const t = setTimeout(() => void load(), query ? 150 : 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  useEffect(() => fd.history.onChanged(() => void load()), []);

  const grouped = useMemo(() => {
    const map = new Map<string, HistoryEntry[]>();
    for (const e of entries) {
      const d = new Date(e.visitedAt);
      const key =
        d.toDateString() === new Date().toDateString()
          ? 'Today'
          : d.toDateString() === new Date(Date.now() - 86400000).toDateString()
            ? 'Yesterday'
            : d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
      const arr = map.get(key) ?? [];
      arr.push(e);
      map.set(key, arr);
    }
    return [...map.entries()];
  }, [entries]);

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const removeSelected = async () => {
    for (const id of selected) await fd.history.remove(id);
    setSelected(new Set());
    show('Removed selected entries');
    await load();
  };

  return (
    <div className="page">
      <div className="page-header">
        <div className="row" style={{ gap: 10 }}>
          <BackForward />
          <div>
            <h1 className="page-title">History</h1>
            <div className="page-sub">{entries.length} entries · stored only on this device unless you enable encrypted sync</div>
          </div>
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          {selected.size > 0 && (
            <button className="btn danger sm" onClick={() => void removeSelected()}>
              <Trash2 size={16} strokeWidth={1.5} /> Delete {selected.size} selected
            </button>
          )}
          <button
            className="btn sm"
            onClick={() => {
              if (confirm('Clear all browsing history? This cannot be undone.')) {
                void fd.history.clear().then(() => {
                  show('History cleared');
                  void load();
                });
              }
            }}
          >
            <Trash2 size={16} strokeWidth={1.5} /> Clear all
          </button>
        </div>
      </div>

      <div className="search-box">
        <Search size={16} className="faint" strokeWidth={1.5} />
        <input placeholder="Search history by title or URL" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search history" />
        {query && (
          <button className="icon-btn" style={{ width: 26, height: 26 }} onClick={() => setQuery('')} aria-label="Clear search">
            <X size={16} strokeWidth={1.5} />
          </button>
        )}
      </div>

      {loading ? (
        <div className="empty">Loading history…</div>
      ) : entries.length === 0 ? (
        <div className="card empty">
          <Clock size={26} strokeWidth={1.5} />
          <h4>{query ? 'No matching history' : 'No history yet'}</h4>
          <div>{query ? 'Try a different search term.' : 'Pages you visit will appear here. Private windows are never saved.'}</div>
        </div>
      ) : (
        grouped.map(([day, items]) => (
          <div key={day} style={{ marginBottom: 20 }}>
            <div className="section-title">{day}</div>
            <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
              {items.map((e) => (
                <div key={e.id} className="list-row" style={{ padding: '9px 14px', gap: 10 }}>
                  <div className="row" style={{ gap: 10, minWidth: 0, flex: 1 }}>
                    <input type="checkbox" checked={selected.has(e.id)} onChange={() => toggle(e.id)} aria-label={`Select ${e.title || e.url}`} />
                    <img
                      src={e.favicon || `${(() => { try { return new URL(e.url).origin; } catch { return ''; } })()}/favicon.ico`}
                      alt=""
                      width={16}
                      height={16}
                      style={{ borderRadius: 4, flex: '0 0 16px' }}
                      onError={(ev) => {
                        (ev.currentTarget as HTMLImageElement).style.visibility = 'hidden';
                      }}
                    />
                    <button style={{ textAlign: 'left', minWidth: 0, flex: 1 }} onClick={() => void fd.tabs.create({ url: e.url })} title={e.url}>
                      <div className="row-title">{e.title || e.url}</div>
                      <div className="row-sub">{e.url}</div>
                    </button>
                  </div>
                  <div className="row" style={{ gap: 4, flexShrink: 0 }}>
                    <span className="faint mono" style={{ fontSize: 11 }} title={formatDate(e.visitedAt)}>
                      {timeAgo(e.visitedAt)}
                      {e.visitCount > 1 ? ` · ${e.visitCount}×` : ''}
                    </span>
                    <button className="icon-btn" title="Open in new tab" aria-label="Open in new tab" onClick={() => void fd.tabs.create({ url: e.url })}>
                      <ExternalLink size={16} strokeWidth={1.5} />
                    </button>
                    <button className="icon-btn" title="Remove from history" aria-label="Remove from history" onClick={() => void fd.history.remove(e.id).then(load)}>
                      <Trash2 size={16} strokeWidth={1.5} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))
      )}
      <InlineToast toast={toast} />
    </div>
  );
}
