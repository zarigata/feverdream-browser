import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Download, Pause, Play, RotateCcw, X, FolderOpen, Trash2, FileText, CheckCircle2, AlertCircle, Loader2 } from 'lucide-react';
import type { DownloadItem } from '@shared/types';
import { fd, formatBytes, timeAgo } from '../lib/fd';

export function DownloadPanel({ onClose }: { onClose: () => void }) {
  const [items, setItems] = useState<DownloadItem[]>([]);
  const [loading, setLoading] = useState(true);
  const ref = useRef<HTMLDivElement>(null);

  // Anchored to the toolbar button's right edge: in a narrow window that pushes the
  // left edge off-screen, so shift it back inside an 8px margin.
  useLayoutEffect(() => {
    const fit = () => {
      const el = ref.current;
      if (!el) return;
      el.style.transform = '';
      const shift = Math.max(0, 8 - el.getBoundingClientRect().left);
      if (shift) el.style.transform = `translateX(${shift}px)`;
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);

  // Escape unmounts the panel with focus inside it; hand focus back to the opener.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    return () => {
      if (opener?.isConnected && (!document.activeElement || document.activeElement === document.body)) opener.focus();
    };
  }, []);

  useEffect(() => {
    let alive = true;
    fd.downloads
      .list()
      .then((d) => alive && setItems(d))
      .finally(() => alive && setLoading(false));
    const off1 = fd.downloads.onChanged((d) => setItems(d));
    const off2 = fd.downloads.onUpdated((item) =>
      setItems((prev) => {
        const found = prev.some((p) => p.id === item.id);
        return found ? prev.map((p) => (p.id === item.id ? { ...p, ...item } : p)) : [item, ...prev];
      }),
    );
    return () => {
      alive = false;
      off1();
      off2();
    };
  }, []);

  const active = items.filter((d) => d.state === 'progressing' || d.state === 'paused');
  const done = items.filter((d) => d.state !== 'progressing' && d.state !== 'paused');

  return (
    <div ref={ref} className="popover download-popover" onKeyDown={(e) => e.key === 'Escape' && onClose()} role="dialog" aria-label="Downloads">
      <div className="panel-row download-head">
        <div className="panel-title row" style={{ gap: 8 }}>
          <Download size={16} strokeWidth={1.5} /> Downloads
          {active.length > 0 && <span className="pill accent">{active.length} active</span>}
        </div>
        <div className="row" style={{ gap: 4 }}>
          {done.length > 0 && (
            <button
              className="btn ghost sm"
              title="Clear completed"
              aria-label="Clear completed downloads"
              onClick={() => void fd.downloads.clear().then(() => fd.downloads.list().then(setItems))}
            >
              <Trash2 size={16} strokeWidth={1.5} />
            </button>
          )}
          <button
            className="btn ghost sm"
            title="Open full downloads page"
            aria-label="Open downloads page"
            onClick={() => {
              onClose();
              void fd.tabs.create({ url: 'feverdream://downloads' });
            }}
          >
            <FolderOpen size={16} strokeWidth={1.5} />
          </button>
        </div>
      </div>
      <div className="download-list">
        {loading ? (
          <div className="empty">
            <Loader2 size={18} className="spin" strokeWidth={1.5} />
          </div>
        ) : items.length === 0 ? (
          <div className="empty">
            <Download size={24} strokeWidth={1.5} />
            <h4>No downloads yet</h4>
            <div>Files you download will show up here.</div>
          </div>
        ) : (
          [...active, ...done].map((d) => (
            <div key={d.id} className="download-row">
              <span
                className="download-state"
                style={{ color: d.state === 'completed' ? 'var(--fd-good)' : d.state === 'interrupted' || d.state === 'cancelled' ? 'var(--fd-bad)' : 'var(--fd-accent-ink)' }}
              >
                {d.state === 'completed' ? (
                  <CheckCircle2 size={16} strokeWidth={1.5} />
                ) : d.state === 'progressing' ? (
                  <Download size={16} strokeWidth={1.5} />
                ) : d.state === 'paused' ? (
                  <Pause size={16} strokeWidth={1.5} />
                ) : (
                  <AlertCircle size={16} strokeWidth={1.5} />
                )}
              </span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="download-name" title={d.filename}>
                  {d.filename}
                </div>
                <div className="download-meta faint">
                  {d.state === 'progressing' && d.totalBytes > 0 ? (
                    <>
                      {formatBytes(d.receivedBytes)} / {formatBytes(d.totalBytes)} · {Math.round(Math.min(100, Math.max(0, (d.receivedBytes / d.totalBytes) * 100)))}%
                    </>
                  ) : d.state === 'completed' ? (
                    <>
                      {formatBytes(d.totalBytes)} · {timeAgo(d.endTime ?? d.startTime)}
                    </>
                  ) : (
                    <>
                      {d.state} · {formatBytes(d.receivedBytes)}
                    </>
                  )}
                </div>
                {d.state === 'progressing' && (
                  <div className="progress" style={{ marginTop: 6 }}>
                    <div style={{ width: `${d.totalBytes > 0 ? Math.min(100, Math.max(0, (d.receivedBytes / d.totalBytes) * 100)) : 0}%` }} />
                  </div>
                )}
                <div className="row" style={{ gap: 2, marginTop: 6 }}>
                  {d.state === 'progressing' && (
                    <button className="btn ghost sm" onClick={() => void fd.downloads.pause(d.id)}>
                      <Pause size={16} strokeWidth={1.5} /> Pause
                    </button>
                  )}
                  {d.state === 'paused' && (
                    <button className="btn ghost sm" onClick={() => void fd.downloads.resume(d.id)}>
                      <Play size={16} strokeWidth={1.5} /> Resume
                    </button>
                  )}
                  {(d.state === 'progressing' || d.state === 'paused') && (
                    <button className="btn ghost sm" onClick={() => void fd.downloads.cancel(d.id)}>
                      <X size={16} strokeWidth={1.5} /> Cancel
                    </button>
                  )}
                  {(d.state === 'interrupted' || d.state === 'cancelled') && (
                    <button className="btn ghost sm" onClick={() => void fd.downloads.retry(d.id)}>
                      <RotateCcw size={16} strokeWidth={1.5} /> Retry
                    </button>
                  )}
                  {d.state === 'completed' && (
                    <>
                      <button className="btn ghost sm" onClick={() => void fd.downloads.open(d.id)}>
                        <FileText size={16} strokeWidth={1.5} /> Open
                      </button>
                      <button className="btn ghost sm" onClick={() => void fd.downloads.show(d.id)}>
                        <FolderOpen size={16} strokeWidth={1.5} /> Show
                      </button>
                    </>
                  )}
                  {d.state !== 'progressing' && d.state !== 'paused' && (
                    <button className="btn ghost sm" title="Remove from list" aria-label="Remove from list" onClick={() => void fd.downloads.remove(d.id)}>
                      <Trash2 size={16} strokeWidth={1.5} />
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
