// Custom in-window titlebar that replaces the OS-native frame on
// Windows / Linux. On macOS the native traffic lights still sit at the
// top-left of the window via Electron's `titleBarStyle: 'hiddenInset'`,
// so we render a transparent spacer row instead that keeps the toolbar
// vertically aligned with the traffic-light cluster.
//
// The bar is draggable so the user can move the frameless window, but
// interactive controls (wordmark menu, window controls) opt out via
// `-webkit-app-region: no-drag` so clicks still reach the buttons.
import { useCallback, useEffect, useState } from 'react';
import { Minus, Square, Copy, X, ChevronDown } from 'lucide-react';
import { cx, fd, isMac } from '../lib/fd';

interface TitleBarProps {
  title: string;
  windowId?: string;
  privateWindow?: boolean;
}

export function TitleBar({ title, windowId, privateWindow }: TitleBarProps) {
  const mac = isMac();
  const [maximized, setMaximized] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  // Sync the maximize indicator with the live window state. `WindowState`
  // exposes a flat `maximized` boolean; query on mount + on each stream.
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const s = await fd.window.state(windowId);
        if (alive && s) setMaximized(!!s.maximized);
      } catch {
        /* ignore — non-fatal indicator */
      }
    })();
    const off = fd.window.onStateChanged?.((s: { id: string; maximized?: boolean }) => {
      if (!windowId || s.id === windowId) setMaximized(!!s.maximized);
    });
    return () => {
      alive = false;
      off?.();
    };
  }, [windowId]);

  const onMinimize = useCallback(() => void fd.window.minimize(windowId), [windowId]);
  const onToggleMax = useCallback(
    () => void fd.window.toggleMaximize(windowId).then(() => setMaximized((v) => !v)),
    [windowId],
  );
  const onClose = useCallback(() => void fd.window.close(windowId), [windowId]);

  // macOS keeps the OS chrome; render only the transparent spacer so the
  // tabstrip/toolbar align correctly underneath the traffic-light cluster.
  if (mac) {
    return <div className="titlebar titlebar--mac" aria-hidden="true" />;
  }

  return (
    <div className={cx('titlebar', 'drag-region')} role="banner" aria-label="Window title bar">
      <div className="titlebar-left no-drag">
        <button
          className="titlebar-brand"
          onClick={() => setMenuOpen((v) => !v)}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          title="Window menu"
        >
          <FeverMark />
          <span className="titlebar-wordmark">FeverDream</span>
          <ChevronDown size={12} strokeWidth={1.5} aria-hidden="true" />
        </button>
        {menuOpen && (
          <>
            <div className="tab-menu-backdrop" onClick={() => setMenuOpen(false)} />
            <div className="titlebar-menu" role="menu">
              <button role="menuitem" onClick={() => { setMenuOpen(false); onToggleMax(); }}>
                {maximized ? 'Restore' : 'Maximize'}
              </button>
              <button role="menuitem" onClick={() => { setMenuOpen(false); onMinimize(); }}>
                Minimize
              </button>
              <div className="titlebar-menu-sep" />
              <button role="menuitem" onClick={() => { setMenuOpen(false); onClose(); }}>Close window</button>
            </div>
          </>
        )}
        <span className="titlebar-title" title={title}>
          {privateWindow ? 'Private — ' : ''}{title || 'FeverDream'}
        </span>
      </div>

      <div className="titlebar-right no-drag">
        <button
          className="titlebar-btn"
          onClick={onMinimize}
          title="Minimize"
          aria-label="Minimize window"
        >
          <Minus size={12} strokeWidth={1.5} />
        </button>
        <button
          className="titlebar-btn"
          onClick={onToggleMax}
          title={maximized ? 'Restore' : 'Maximize'}
          aria-label={maximized ? 'Restore window' : 'Maximize window'}
        >
          {maximized ? (
            <Copy size={11} strokeWidth={1.5} />
          ) : (
            <Square size={11} strokeWidth={1.5} />
          )}
        </button>
        <button
          className="titlebar-btn titlebar-btn-close"
          onClick={onClose}
          title="Close"
          aria-label="Close window"
        >
          <X size={12} strokeWidth={1.5} />
        </button>
      </div>
    </div>
  );
}

/** Small custom glyph for FeverDream — a 16×16 ink flame rendered as inline
 *  SVG so it scales crisply and picks up the active accent via `currentColor`.
 *  No emoji, no gradient. The flat shape mirrors the product's calm dark UI
 *  and stays inside the icon stroke weight used everywhere else. */
function FeverMark() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      role="img"
      aria-label="FeverDream"
      className="titlebar-mark"
    >
      <path
        d="M8 1.6c.4 2.3-.6 3.6-1.7 4.7C5 7.6 4.2 8.8 4.2 10.4a3.8 3.8 0 1 0 7.6 0c0-1.6-.6-2.7-1.6-3.7-.6-.6-.9-1.4-.7-2.5-1.3.7-2 1.8-2.2 3.1-.4-.6-.6-1.4-.4-2.4.3.6.9.9 1.4.7.5-.2.8-.7.7-1.3-.2.4-.6.5-.9.4-.4-.2-.6-.6-.4-1 .1.2.3.3.5.3.4 0 .7-.4.6-.8-.1-.3 0-.7.2-1Z"
        fill="currentColor"
      />
    </svg>
  );
}
