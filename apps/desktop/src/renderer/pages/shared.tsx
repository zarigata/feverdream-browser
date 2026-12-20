import { useCallback, useState } from 'react';
import { ArrowLeft, ArrowRight, RotateCw, Settings, History, Bookmark, Download, KeyRound, Sparkles, Gauge, Home } from 'lucide-react';
import { fd } from '../lib/fd';

export function InternalToolbar({ title }: { title?: string }) {
  return (
    <div className="internal-toolbar">
      <span className="internal-mark">F</span>
      {title && <span className="internal-title">{title}</span>}
      <span style={{ flex: 1 }} />
      <button className="btn ghost sm" onClick={() => void fd.tabs.create({ url: 'feverdream://newtab' })}>
        <Home size={16} strokeWidth={1.5} /> New tab
      </button>
      <button className="btn ghost sm" onClick={() => void fd.tabs.create({ url: 'feverdream://history' })}>
        <History size={16} strokeWidth={1.5} /> History
      </button>
      <button className="btn ghost sm" onClick={() => void fd.tabs.create({ url: 'feverdream://bookmarks' })}>
        <Bookmark size={16} strokeWidth={1.5} /> Bookmarks
      </button>
      <button className="btn ghost sm" onClick={() => void fd.tabs.create({ url: 'feverdream://downloads' })}>
        <Download size={16} strokeWidth={1.5} /> Downloads
      </button>
      <button className="btn ghost sm" onClick={() => void fd.tabs.create({ url: 'feverdream://passwords' })}>
        <KeyRound size={16} strokeWidth={1.5} /> Passwords
      </button>
      <button className="btn ghost sm" onClick={() => void fd.tabs.create({ url: 'feverdream://mods' })}>
        <Sparkles size={16} strokeWidth={1.5} /> Mods
      </button>
      <button className="btn ghost sm" onClick={() => void fd.tabs.create({ url: 'feverdream://performance' })}>
        <Gauge size={16} strokeWidth={1.5} /> Performance
      </button>
      <button className="btn ghost sm" onClick={() => void fd.tabs.create({ url: 'feverdream://settings' })}>
        <Settings size={16} strokeWidth={1.5} /> Settings
      </button>
    </div>
  );
}

export function useInlineToast(): { toast: { text: string; kind: 'info' | 'success' | 'error' } | null; show: (text: string, kind?: 'info' | 'success' | 'error') => void } {
  const [toast, setToast] = useState<{ text: string; kind: 'info' | 'success' | 'error' } | null>(null);
  const show = useCallback((text: string, kind: 'info' | 'success' | 'error' = 'success') => {
    setToast({ text, kind });
    setTimeout(() => setToast((cur) => (cur?.text === text ? null : cur)), 3600);
  }, []);
  return { toast, show };
}

export function InlineToast({ toast }: { toast: { text: string; kind: 'info' | 'success' | 'error' } | null }) {
  if (!toast) return null;
  return (
    <div className={`toast ${toast.kind}`} style={{ position: 'fixed', right: 18, bottom: 18, zIndex: 90 }} role="status">
      {toast.text}
    </div>
  );
}

export function PageHeader({ title, sub, children }: { title: string; sub?: string; children?: React.ReactNode }) {
  return (
    <div className="page-header">
      <div>
        <h1 className="page-title">{title}</h1>
        {sub && <div className="page-sub">{sub}</div>}
      </div>
      {children && <div className="row wrap">{children}</div>}
    </div>
  );
}

export function BackForward() {
  return (
    <div className="row" style={{ gap: 2 }}>
      <button className="icon-btn" title="Back" aria-label="Back" onClick={() => history.back()}>
        <ArrowLeft size={16} strokeWidth={1.5} />
      </button>
      <button className="icon-btn" title="Forward" aria-label="Forward" onClick={() => history.forward()}>
        <ArrowRight size={16} strokeWidth={1.5} />
      </button>
      <button className="icon-btn" title="Reload" aria-label="Reload" onClick={() => location.reload()}>
        <RotateCw size={16} strokeWidth={1.5} />
      </button>
    </div>
  );
}
