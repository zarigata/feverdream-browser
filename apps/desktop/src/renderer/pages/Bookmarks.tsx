import { useEffect, useMemo, useState } from 'react';
import { Plus, Trash2, Search, FolderPlus, Download, Upload, Pencil, Check, X, Folder, Globe } from 'lucide-react';
import type { Bookmark } from '@shared/types';
import { fd, displayUrl, formatDate } from '../lib/fd';
import { BackForward, InlineToast, useInlineToast } from './shared';

export function BookmarksPage() {
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [newFolder, setNewFolder] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editUrl, setEditUrl] = useState('');
  const { toast, show } = useInlineToast();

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

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return bookmarks;
    return bookmarks.filter((b) => b.title.toLowerCase().includes(q) || b.url.toLowerCase().includes(q) || (b.folder ?? '').toLowerCase().includes(q));
  }, [bookmarks, query]);

  const folders = useMemo(() => {
    const map = new Map<string, Bookmark[]>();
    for (const b of filtered) {
      const key = b.folder?.trim() || 'Unfiled';
      const arr = map.get(key) ?? [];
      arr.push(b);
      map.set(key, arr);
    }
    return [...map.entries()].sort(([a], [b]) => (a === 'Unfiled' ? 1 : b === 'Unfiled' ? -1 : a.localeCompare(b)));
  }, [filtered]);

  const add = async () => {
    let url = newUrl.trim();
    if (!url) return;
    if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) url = `https://${url}`;
    const title = newTitle.trim() || displayUrl(url);
    try {
      const b = await fd.bookmarks.add({ url, title, folder: newFolder.trim() || null });
      // The main process also broadcasts bookmarks:changed; replace by id so the
      // optimistic update never appends a duplicate when the event lands first.
      setBookmarks((prev) => (prev.some((x) => x.id === b.id) ? prev.map((x) => (x.id === b.id ? b : x)) : [...prev, b]));
    } catch {
      /* event refreshes the list */
    }
    setNewTitle('');
    setNewUrl('');
    setNewFolder('');
    setAdding(false);
    show('Bookmark added');
  };

  const exportBookmarks = async () => {
    const p = await fd.bookmarks.export();
    if (p) show(`Exported to ${p}`);
    else show('Export cancelled', 'info');
  };

  const importBookmarks = async () => {
    try {
      const r = await fd.bookmarks.import();
      show(`Imported ${r.bookmarks} bookmarks${r.skipped ? `, skipped ${r.skipped}` : ''}`);
    } catch (err) {
      show((err as Error).message, 'error');
    }
  };

  return (
    <div className="page narrow">
      <div className="page-header">
        <div className="row" style={{ gap: 10 }}>
          <BackForward />
          <div>
            <h1 className="page-title">Bookmarks</h1>
            <div className="page-sub">{bookmarks.length} bookmarks · synced encrypted when Google Drive sync is on</div>
          </div>
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          <button className="btn ghost sm" onClick={() => void importBookmarks()} title="Import bookmarks HTML">
            <Upload size={16} strokeWidth={1.5} /> Import
          </button>
          <button className="btn ghost sm" onClick={() => void exportBookmarks()} title="Export bookmarks HTML">
            <Download size={16} strokeWidth={1.5} /> Export
          </button>
          <button className="btn primary sm" onClick={() => setAdding((v) => !v)}>
            <Plus size={16} strokeWidth={1.5} /> Add bookmark
          </button>
        </div>
      </div>

      <div className="search-box">
        <Search size={16} className="faint" strokeWidth={1.5} />
        <input placeholder="Search bookmarks" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search bookmarks" />
      </div>

      {adding && (
        <div className="card">
          <h3>New bookmark</h3>
          <div className="grid two">
            <div className="field">
              <label>Title</label>
              <input className="input" value={newTitle} onChange={(e) => setNewTitle(e.target.value)} placeholder="My favorite site" autoFocus />
            </div>
            <div className="field">
              <label>URL</label>
              <input className="input" value={newUrl} onChange={(e) => setNewUrl(e.target.value)} placeholder="https://example.com" onKeyDown={(e) => e.key === 'Enter' && void add()} />
            </div>
          </div>
          <div className="field">
            <label>Folder (optional)</label>
            <input className="input" value={newFolder} onChange={(e) => setNewFolder(e.target.value)} placeholder="e.g. Work" list="bm-folders" />
            <datalist id="bm-folders">
              {[...new Set(bookmarks.map((b) => b.folder).filter(Boolean))].map((f) => (
                <option key={f} value={f!} />
              ))}
            </datalist>
          </div>
          <div className="row" style={{ gap: 8 }}>
            <button className="btn primary" disabled={!newUrl.trim()} onClick={() => void add()}>
              <FolderPlus size={16} strokeWidth={1.5} /> Save bookmark
            </button>
            <button className="btn ghost" onClick={() => setAdding(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {bookmarks.length === 0 ? (
        <div className="card empty">
          <Globe size={26} strokeWidth={1.5} />
          <h4>No bookmarks yet</h4>
          <div>Click the star in the toolbar to bookmark a page, or add one above.</div>
        </div>
      ) : filtered.length === 0 ? (
        <div className="card empty">No bookmarks match “{query}”.</div>
      ) : (
        folders.map(([folder, items]) => (
          <div key={folder} style={{ marginBottom: 16 }}>
            <div className="section-title row" style={{ gap: 6, marginTop: 8 }}>
              <Folder size={16} strokeWidth={1.5} /> {folder} <span className="faint mono">({items.length})</span>
            </div>
            <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
              {items.map((b) => (
                <div key={b.id} className="list-row" style={{ padding: '9px 14px', gap: 10 }}>
                  {editing === b.id ? (
                    <div className="row" style={{ gap: 6, flex: 1 }}>
                      <input className="input input-sm" style={{ flex: '1 1 140px' }} value={editTitle} onChange={(e) => setEditTitle(e.target.value)} placeholder="Title" autoFocus />
                      <input className="input input-sm" style={{ flex: '2 1 220px' }} value={editUrl} onChange={(e) => setEditUrl(e.target.value)} placeholder="URL" />
                      <button
                        className="icon-btn"
                        title="Save"
                        aria-label="Save bookmark"
                        onClick={() => {
                          void fd.bookmarks
                            .update(b.id, { title: editTitle.trim() || b.title, url: editUrl.trim() || b.url, folder: b.folder })
                            .then(() => fd.bookmarks.list().then(setBookmarks));
                          setEditing(null);
                        }}
                      >
                        <Check size={16} strokeWidth={1.5} />
                      </button>
                      <button className="icon-btn" title="Cancel" aria-label="Cancel edit" onClick={() => setEditing(null)}>
                        <X size={16} strokeWidth={1.5} />
                      </button>
                    </div>
                  ) : (
                    <>
                      <button style={{ textAlign: 'left', minWidth: 0, flex: 1 }} onClick={() => void fd.tabs.create({ url: b.url })} title={b.url}>
                        <div className="row-title">{b.title || displayUrl(b.url)}</div>
                        <div className="row-sub">
                          {b.url} · added {formatDate(b.createdAt)}
                        </div>
                      </button>
                      <div className="row" style={{ gap: 2, flexShrink: 0 }}>
                        <button
                          className="icon-btn"
                          title="Edit bookmark"
                          aria-label="Edit bookmark"
                          onClick={() => {
                            setEditing(b.id);
                            setEditTitle(b.title);
                            setEditUrl(b.url);
                          }}
                        >
                          <Pencil size={16} strokeWidth={1.5} />
                        </button>
                        <button
                          className="icon-btn"
                          title="Delete bookmark"
                          aria-label="Delete bookmark"
                          onClick={() => void fd.bookmarks.remove(b.id).then(() => setBookmarks((prev) => prev.filter((x) => x.id !== b.id)))}
                        >
                          <Trash2 size={16} strokeWidth={1.5} />
                        </button>
                      </div>
                    </>
                  )}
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
