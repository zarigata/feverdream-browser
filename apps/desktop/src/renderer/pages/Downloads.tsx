import { useEffect, useMemo, useState } from 'react';
import { Download, Search, Pause, Play, X, RotateCcw, FileText, FolderOpen, Trash2, CheckCircle2, AlertCircle } from 'lucide-react';
import type { DownloadItem } from '@shared/types';
import { fd, formatBytes, formatDate } from '../lib/fd';
import { BackForward, InlineToast, useInlineToast } from './shared';

function statePill(state: DownloadItem['state']) {
  switch (state) {
    case 'completed':
      return <span className="pill good">Completed</span>;
    case 'progressing':
      return <span className="pill accent">Downloading</span>;
    case 'paused':
      return <span className="pill warn">Paused</span>;
    case 'interrupted':
      return <span className="pill bad">Interrupted</span>;
    case 'cancelled':
      return <span className="pill">Cancelled</span>;
  }
}

export function DownloadsPage() {
  const [items, setItems] = useState<DownloadItem[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const { toast, show } = useInlineToast();

  useEffect(() => {
    let alive = true;
    fd.downloads
      .list()
      .then((d) => alive && setItems(d))
      .finally(() => alive && setLoading(false));
    const offs: (() => void)[] = [];
    offs.push(
      fd.downloads.onChanged((d) => setItems(d)),
      fd.downloads.onUpdated((item) =>
        setItems((prev) => {
          const exists = prev.some((p) => p.id === item.id);
          return exists ? prev.map((p) => (p.id === item.id ? { ...p, ...item } : p)) : [item, ...prev];
        }),
      ),
    );
    return () => {
      alive = false;
      offs.forEach((o) => o());
    };
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((d) => d.filename.toLowerCase().includes(q) || d.url.toLowerCase().includes(q));
  }, [items, query]);

  const active = filtered.filter((d) => d.state === 'progressing' || d.state === 'paused');
  const rest = filtered.filter((d) => d.state !== 'progressing' && d.state !== 'paused');

  const openFile = async (d: DownloadItem) => {
    try {
      await fd.downloads.open(d.id);
    } catch (err) {
      show((err as Error).message, 'error');
    }
  };

  const renderRow = (d: DownloadItem) => (
    <tr key={d.id}>
      <td className="dl-secondary" style={{ width: 34 }}>
        {d.state === 'completed' ? (
          <CheckCircle2 size={16} strokeWidth={1.5} style={{ color: 'var(--fd-good)' }} />
        ) : d.state === 'progressing' || d.state === 'paused' ? (
          <Download size={16} strokeWidth={1.5} style={{ color: 'var(--fd-accent-ink)' }} />
        ) : (
          <AlertCircle size={16} strokeWidth={1.5} style={{ color: 'var(--fd-bad)' }} />
        )}
      </td>
      <td>
        <div className="row-title" style={{ maxWidth: 'min(360px, 30vw)' }} title={d.filename}>
          {d.filename}
        </div>
        <div className="row-sub" style={{ maxWidth: 'min(420px, 30vw)' }} title={d.url}>
          {d.url}
        </div>
        {d.state === 'progressing' && (
          <div className="progress" style={{ marginTop: 6, maxWidth: 300 }}>
            <div style={{ width: `${d.totalBytes > 0 ? Math.min(100, Math.max(0, (d.receivedBytes / d.totalBytes) * 100)) : 0}%` }} />
          </div>
        )}
      </td>
      <td>{statePill(d.state)}</td>
      <td className="mono dl-secondary" style={{ whiteSpace: 'nowrap' }}>
        {d.totalBytes > 0 ? `${formatBytes(d.receivedBytes)} / ${formatBytes(d.totalBytes)}` : formatBytes(d.receivedBytes)}
      </td>
      <td className="faint mono dl-secondary" style={{ whiteSpace: 'nowrap', fontSize: 12 }}>
        {formatDate(d.startTime)}
      </td>
      <td>
        <div className="row" style={{ gap: 2, justifyContent: 'flex-end' }}>
          {d.state === 'progressing' && (
            <button className="icon-btn" title="Pause" aria-label="Pause" onClick={() => void fd.downloads.pause(d.id)}>
              <Pause size={16} strokeWidth={1.5} />
            </button>
          )}
          {d.state === 'paused' && (
            <button className="icon-btn" title="Resume" aria-label="Resume" onClick={() => void fd.downloads.resume(d.id)}>
              <Play size={16} strokeWidth={1.5} />
            </button>
          )}
          {(d.state === 'progressing' || d.state === 'paused') && (
            <button className="icon-btn" title="Cancel" aria-label="Cancel" onClick={() => void fd.downloads.cancel(d.id)}>
              <X size={16} strokeWidth={1.5} />
            </button>
          )}
          {(d.state === 'interrupted' || d.state === 'cancelled') && (
            <button className="icon-btn" title="Retry" aria-label="Retry" onClick={() => void fd.downloads.retry(d.id)}>
              <RotateCcw size={16} strokeWidth={1.5} />
            </button>
          )}
          {d.state === 'completed' && (
            <>
              <button className="icon-btn" title="Open file" aria-label="Open file" onClick={() => void openFile(d)}>
                <FileText size={16} strokeWidth={1.5} />
              </button>
              <button
                className="icon-btn"
                title="Show in folder"
                aria-label="Show in folder"
                onClick={() => {
                  void fd.downloads.show(d.id).catch((err) => show((err as Error).message, 'error'));
                }}
              >
                <FolderOpen size={16} strokeWidth={1.5} />
              </button>
            </>
          )}
          {d.state !== 'progressing' && d.state !== 'paused' && (
            <button className="icon-btn" title="Remove from list" aria-label="Remove from list" onClick={() => void fd.downloads.remove(d.id)}>
              <Trash2 size={16} strokeWidth={1.5} />
            </button>
          )}
        </div>
      </td>
    </tr>
  );

  return (
    <div className="page">
      <div className="page-header">
        <div className="row" style={{ gap: 10 }}>
          <BackForward />
          <div>
            <h1 className="page-title">Downloads</h1>
            <div className="page-sub">{items.length} file{items.length === 1 ? '' : 's'} · saved directly to disk and never uploaded</div>
          </div>
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          <button
            className="btn sm"
            onClick={() => {
              if (confirm('Clear completed downloads from the list? Files on disk are not deleted.')) {
                void fd.downloads.clear().then(() => {
                  fd.downloads.list().then(setItems);
                  show('Cleared completed downloads');
                });
              }
            }}
          >
            <Trash2 size={16} strokeWidth={1.5} /> Clear completed
          </button>
        </div>
      </div>

      <div className="search-box">
        <Search size={16} className="faint" strokeWidth={1.5} />
        <input placeholder="Search downloads" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search downloads" />
      </div>

      {loading ? (
        <div className="card empty">Loading downloads…</div>
      ) : filtered.length === 0 ? (
        <div className="card empty">
          <Download size={26} strokeWidth={1.5} />
          <h4>No downloads{query ? ' match your search' : ' yet'}</h4>
          <div>Files you download from any tab will appear here with pause, resume and retry controls.</div>
        </div>
      ) : (
        <>
          {active.length > 0 && (
            <div className="card" style={{ padding: 0, overflow: 'hidden', marginBottom: 16 }}>
              <div className="card-table-head">In progress</div>
              <div style={{ overflowX: 'auto' }}>
                <table className="list dl-list">
                  <tbody>{active.map(renderRow)}</tbody>
                </table>
              </div>
            </div>
          )}
          {rest.length > 0 && (
            <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
              <div style={{ overflowX: 'auto' }}>
                <table className="list dl-list">
                  <thead>
                    <tr>
                      <th className="dl-secondary" />
                      <th>File</th>
                      <th>Status</th>
                      <th className="dl-secondary">Size</th>
                      <th className="dl-secondary">Started</th>
                      <th style={{ textAlign: 'right' }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>{rest.map(renderRow)}</tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
      <InlineToast toast={toast} />
    </div>
  );
}
