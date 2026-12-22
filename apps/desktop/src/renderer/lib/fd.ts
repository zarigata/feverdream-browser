// Renderer-side helpers over window.feverdream: hooks, formatters, favicon,
// theme application and sound effects.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Settings } from '@shared/types';
import { inkOnAccent, readableAccent, resolveThemeId, themeDef } from './themes';

export const fd = window.feverdream;

export function isMac(): boolean {
  // Prefer the host OS reported by preload (locked at process start, so no
  // UA sniffing required); fall back to UA only if the bridge isn't there,
  // which would mean the renderer is being run outside Electron.
  const fromBridge = (window.feverdream as { platform?: string } | undefined)?.platform;
  if (fromBridge === 'darwin') return true;
  if (fromBridge === 'win32' || fromBridge === 'linux') return false;
  const ua = navigator.userAgent;
  return /Mac/i.test(ua) || /Mac/.test(navigator.platform);
}

export function isWin(): boolean {
  const fromBridge = (window.feverdream as { platform?: string } | undefined)?.platform;
  if (fromBridge === 'win32') return true;
  if (fromBridge === 'darwin' || fromBridge === 'linux') return false;
  return /Windows/i.test(navigator.userAgent);
}

export function isLinux(): boolean {
  const fromBridge = (window.feverdream as { platform?: string } | undefined)?.platform;
  if (fromBridge === 'linux') return true;
  if (fromBridge === 'darwin' || fromBridge === 'win32') return false;
  return /Linux/i.test(navigator.userAgent) && !/Android/i.test(navigator.userAgent);
}

/** Cached host platform string, or `null` if not running under Electron. */
export function hostPlatform(): 'darwin' | 'win32' | 'linux' | null {
  const p = (window.feverdream as { platform?: string } | undefined)?.platform;
  if (p === 'darwin' || p === 'win32' || p === 'linux') return p;
  return null;
}

export function isRailWindow(): boolean {
  return new URLSearchParams(location.search).get('rail') === '1';
}

export function getWindowIdParam(): string {
  return new URLSearchParams(location.search).get('windowId') || '';
}

export function useAsync<T>(loader: () => Promise<T>, deps: unknown[] = []): { data: T | null; error: string | null; loading: boolean; reload: () => void } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const loaderRef = useRef(loader);
  loaderRef.current = loader;
  useEffect(() => {
    let alive = true;
    setLoading(true);
    loaderRef
      .current()
      .then((v) => {
        if (alive) {
          setData(v);
          setError(null);
        }
      })
      .catch((err) => {
        if (alive) setError((err as Error)?.message ?? String(err));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return { data, error, loading, reload: () => setTick((t) => t + 1) };
}

export function useEvent<T>(subscribe: (cb: (value: T) => void) => () => void, initial: T): T {
  const [value, setValue] = useState<T>(initial);
  const subRef = useRef(subscribe);
  subRef.current = subscribe;
  useEffect(() => subRef.current(setValue), []);
  return value;
}

export function applyTheme(settings: Pick<Settings, 'themeId' | 'accentColor' | 'customCss' | 'density' | 'tabLayout'>): void {
  const root = document.documentElement;
  const id = resolveThemeId(settings.themeId);
  const def = themeDef(id);
  root.setAttribute('data-theme', id);
  root.setAttribute('data-theme-mode', def.mode);
  root.setAttribute('data-density', settings.tabLayout === 'compact' ? 'compact' : settings.density);
  const custom = settings.accentColor && /^#[0-9a-fA-F]{6}$/.test(settings.accentColor) ? settings.accentColor : '';
  if (custom) {
    const surface = def.mode === 'light' ? '#ffffff' : '#232325';
    const ink = def.mode === 'light' ? '#111827' : '#ededed';
    root.style.setProperty('--fd-accent', custom);
    root.style.setProperty('--fd-accent-soft', hexToRgba(custom, 0.14));
    root.style.setProperty('--fd-accent-contrast', inkOnAccent(custom));
    root.style.setProperty('--fd-accent-ink', readableAccent(custom, surface, ink));
  } else {
    root.style.removeProperty('--fd-accent');
    root.style.removeProperty('--fd-accent-soft');
    root.style.removeProperty('--fd-accent-contrast');
    root.style.removeProperty('--fd-accent-ink');
  }
  let style = document.getElementById('fd-custom-css') as HTMLStyleElement | null;
  if (!style) {
    style = document.createElement('style');
    style.id = 'fd-custom-css';
    document.head.appendChild(style);
  }
  style.textContent = settings.customCss || '';
}

// Active mod theme tokens are re-validated in the renderer (defense in depth
// against a tampered index on disk) before being injected as :root vars.
const MOD_TOKEN_KEY_RE = /^--fd-[a-z0-9-]+$/;
const MOD_TOKEN_BAD_RE = /[;{}<>\\]|url\s*\(|expression\s*\(|javascript:|@import|\/\*|\*\/|[\u0000-\u001f\u007f]/i;

// Monotonic generation for mod-theme applications: `mods:changed` and
// `settings:changed` can race (deactivate broadcasts both), so an older
// async apply must never overwrite a newer clear/apply once it resolves.
let modThemeGeneration = 0;

/** Apply the active mod's manifest.theme tokens (cleared when none is active). */
export async function applyActiveModTheme(activeModId: string | null): Promise<void> {
  const generation = ++modThemeGeneration;
  let style = document.getElementById('fd-mod-theme') as HTMLStyleElement | null;
  if (!style) {
    style = document.createElement('style');
    style.id = 'fd-mod-theme';
    document.head.appendChild(style);
  }
  if (!activeModId) {
    style.textContent = '';
    return;
  }
  const mods = await fd.mods.list().catch(() => []);
  if (generation !== modThemeGeneration) return;
  if (!style.isConnected) style = document.getElementById('fd-mod-theme') as HTMLStyleElement | null;
  if (!style) return;
  const mod = mods.find((m) => m.manifest.id === activeModId && m.enabled);
  const theme = mod?.manifest.theme;
  if (!theme) {
    style.textContent = '';
    return;
  }
  const decls: string[] = [];
  for (const [k, v] of Object.entries(theme)) {
    if (!MOD_TOKEN_KEY_RE.test(k) || typeof v !== 'string' || !v || v.length > 200 || MOD_TOKEN_BAD_RE.test(v)) continue;
    decls.push(`${k}: ${v}`);
  }
  style.textContent = decls.length ? `:root { ${decls.join('; ')} }` : '';
}

/** Apply theme on mount and keep it in sync with settings and mod changes. */
export function useThemeSync(): void {
  useEffect(() => {
    let alive = true;
    let activeModId: string | null = null;
    const sync = (s: Settings) => {
      if (!alive) return;
      applyTheme(s);
      activeModId = s.activeModId ?? null;
      void applyActiveModTheme(activeModId);
    };
    fd.settings
      .get()
      .then((s) => sync(s))
      .catch(() => undefined);
    const off = fd.settings.onChanged(sync);
    const offMods = fd.mods.onChanged(() => {
      if (alive) void applyActiveModTheme(activeModId);
    });
    return () => {
      alive = false;
      off();
      offMods();
    };
  }, []);
}

export function hexToRgba(hex: string, alpha: number): string {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  if (h.length !== 6 || !/^[0-9a-fA-F]{6}$/.test(h) || !Number.isFinite(alpha)) return `rgba(255,93,143,${Number.isFinite(alpha) ? alpha : 0.14})`;
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

/* ------------------------------ favicons -------------------------------- */

/** Only sources the chrome CSP (img-src 'self' data: https:) can load; others use the built-in icon. */
export function faviconForUrl(url: string, given?: string | null): string | null {
  if (given && /^(https:|data:)/.test(given)) return given;
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:') return null;
    return `${u.origin}/favicon.ico`;
  } catch {
    return null;
  }
}

export function displayUrl(url: string): string {
  if (!url) return '';
  if (url.startsWith('feverdream://')) return url;
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, '');
    if (u.pathname === '/' && !u.search && !u.hash) return host;
    return host + u.pathname + u.search;
  } catch {
    return url;
  }
}

export function timeAgo(ts: number): string {
  const diff = Date.now() - ts;
  const s = Math.floor(diff / 1000);
  if (s < 45) return 'just now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d ago`;
  return new Date(ts).toLocaleDateString();
}

export function formatDate(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0 || ts > 8.64e15) return '—';
  return new Date(ts).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / 1024 ** i).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const s = Math.floor(seconds % 60);
  const m = Math.floor((seconds / 60) % 60);
  const h = Math.floor(seconds / 3600);
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/* ------------------------------- sounds -------------------------------- */

type SoundName = 'click' | 'tab-open' | 'tab-close' | 'navigate' | 'toggle' | 'download' | 'error' | 'keypress';

const SOUND_FILES: Record<SoundName, string> = {
  click: 'click.wav',
  'tab-open': 'tab-open.wav',
  'tab-close': 'tab-close.wav',
  navigate: 'navigate.wav',
  toggle: 'toggle.wav',
  download: 'download.wav',
  error: 'error.wav',
  keypress: 'click.wav',
};

let audioCtx: AudioContext | null = null;
let cachedBuffers = new Map<string, AudioBuffer>();
let soundSettings = { enabled: true, volume: 0.5, keyboardSounds: false, customBase: null as string | null };

export function configureSounds(s: { soundsEnabled: boolean; soundVolume: number; keyboardSounds: boolean }, customBase: string | null = null): void {
  soundSettings = { enabled: s.soundsEnabled, volume: s.soundVolume, keyboardSounds: s.keyboardSounds, customBase };
}

export async function playSound(name: SoundName, force = false): Promise<void> {
  if (!force && (!soundSettings.enabled || soundSettings.volume <= 0)) return;
  if (name === 'keypress' && !soundSettings.keyboardSounds && !force) return;
  try {
    audioCtx = audioCtx ?? new AudioContext();
    if (audioCtx.state === 'suspended') await audioCtx.resume();
    const file = SOUND_FILES[name];
    let buffer = cachedBuffers.get(file);
    if (!buffer) {
      let res: Response | null = null;
      if (soundSettings.customBase) {
        try {
          res = await fetch(`${soundSettings.customBase}/${file}`);
          if (!res.ok) res = null;
        } catch {
          res = null;
        }
      }
      if (!res) {
        // Built-in sounds are bundled as static assets served from the same origin.
        res = await fetch(new URL(`assets/audio/${file}`, document.baseURI).toString());
      }
      if (!res.ok) return;
      const arr = await res.arrayBuffer();
      buffer = await audioCtx.decodeAudioData(arr);
      cachedBuffers.set(file, buffer);
    }
    const src = audioCtx.createBufferSource();
    src.buffer = buffer;
    const gain = audioCtx.createGain();
    gain.gain.value = Math.min(1, soundSettings.volume) * 0.7;
    src.connect(gain).connect(audioCtx.destination);
    src.start();
  } catch {
    /* sound is best-effort */
  }
}

/* --------------------------- UI copy helpers --------------------------- */

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}
