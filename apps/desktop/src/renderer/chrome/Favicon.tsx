import { useEffect, useState } from 'react';
import { Globe, Lock, Search, FileText, Settings, History, Bookmark, Download, KeyRound, Sparkles, Gauge, Info, Shield, Keyboard, Upload, Scale, AlertTriangle, LayoutGrid, type LucideIcon } from 'lucide-react';
import { faviconForUrl } from '../lib/fd';

const INTERNAL_ICONS: Record<string, LucideIcon> = {
  newtab: Sparkles,
  settings: Settings,
  history: History,
  bookmarks: Bookmark,
  downloads: Download,
  passwords: KeyRound,
  mods: Sparkles,
  performance: Gauge,
  about: Info,
  privacy: Shield,
  shortcuts: Keyboard,
  import: Upload,
  licenses: Scale,
  error: AlertTriangle,
};

export function Favicon({ url, given, size = 16, fallback }: { url: string; given?: string | null; size?: number; fallback?: LucideIcon }) {
  const [failed, setFailed] = useState(false);
  const src = faviconForUrl(url, given);
  useEffect(() => setFailed(false), [src]);

  if (url.startsWith('feverdream://')) {
    const page = url.replace('feverdream://', '').split(/[/?#]/)[0];
    const Icon = INTERNAL_ICONS[page] ?? Sparkles;
    return <Icon size={size} strokeWidth={1.5} />;
  }
  if (src && !failed) {
    return <img className="tab-favicon" style={{ width: size, height: size }} src={src} alt="" onError={() => setFailed(true)} draggable={false} />;
  }
  if (!url || url === 'about:blank') {
    const Icon = fallback ?? LayoutGrid;
    return <Icon size={size} strokeWidth={1.5} />;
  }
  const icon = fallback ?? (url.startsWith('https://') ? Lock : url.startsWith('http://') ? Globe : Search);
  const Icon = icon;
  return <Icon size={size} strokeWidth={1.5} />;
}

export function isInternal(url: string): boolean {
  return url.startsWith('feverdream://');
}

export function pageTitleFromUrl(url: string): string {
  if (!url) return 'New Tab';
  if (url.startsWith('feverdream://')) {
    const p = url.replace('feverdream://', '').split(/[/?#]/)[0];
    const titles: Record<string, string> = {
      newtab: 'New Tab',
      settings: 'Settings',
      history: 'History',
      bookmarks: 'Bookmarks',
      downloads: 'Downloads',
      passwords: 'Passwords',
      mods: 'Mods',
      performance: 'Performance',
      about: 'About FeverDream',
      privacy: 'Privacy & data',
      shortcuts: 'Keyboard shortcuts',
      import: 'Import',
      licenses: 'Open-source licenses',
      error: 'Page unavailable',
    };
    return titles[p] ?? 'FeverDream';
  }
  try {
    return new URL(url).hostname.replace(/^www\./, '') || url;
  } catch {
    return url;
  }
}

export { FileText };
