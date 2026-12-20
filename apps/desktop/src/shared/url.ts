// Pure URL/omnibox helpers shared by main and renderer. No Electron imports.
import type { Settings } from './types';
import { DEFAULT_SEARCH_ENGINES } from './defaults';

const SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
const IPV4_RE = /^(\d{1,3}\.){3}\d{1,3}(:\d+)?(\/.*)?$/;
const LOCALHOST_RE = /^localhost(:\d+)?(\/.*)?$/i;
const HOSTLIKE_RE = /^[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?)+\.[a-zA-Z]{2,}(:\d+)?(\/.*)?$/;
const SINGLE_WORD_DOMAIN_RE = /^[a-zA-Z0-9-]{2,}\.[a-zA-Z]{2,}(:\d+)?(\/.*)?$/;
const INTERNAL_RE = /^feverdream:\/\/([a-z]+)([/?#].*)?$/i;

export const INTERNAL_PAGES = new Set([
  'newtab',
  'settings',
  'history',
  'bookmarks',
  'downloads',
  'passwords',
  'mods',
  'performance',
  'about',
  'privacy',
  'shortcuts',
  'import',
  'licenses',
  'error',
]);

export function searchUrlFor(query: string, settings?: Pick<Settings, 'searchEngineId' | 'customSearchUrl'>): string {
  const q = encodeURIComponent(query);
  if (settings?.searchEngineId === 'custom' && settings.customSearchUrl) {
    const template = settings.customSearchUrl;
    // The Settings UI documents `%s` as the query placeholder; `{query}` is
    // kept for older saved values. Without a placeholder, append the query.
    if (template.includes('%s')) return template.replace('%s', q);
    if (template.includes('{query}')) return template.replace('{query}', q);
    return template + q;
  }
  const engine =
    DEFAULT_SEARCH_ENGINES.find((e) => e.id === settings?.searchEngineId) ??
    DEFAULT_SEARCH_ENGINES.find((e) => e.id === 'feverdream') ??
    DEFAULT_SEARCH_ENGINES[0];
  return engine.searchUrl.replace('{query}', q);
}

// `host:port` (e.g. localhost:3000, example.com:8080/x) looks like a scheme to
// a naive regex because "localhost:" and "example.com:" match scheme grammar.
// Digits after the colon mean it is a port, so defer to the host branch.
function hasScheme(value: string): boolean {
  if (!SCHEME_RE.test(value)) return false;
  const rest = value.slice(value.indexOf(':') + 1);
  return !/^\d+(?:[/?#]|$)/.test(rest);
}

export function looksLikeUrl(input: string): boolean {
  const value = input.trim();
  if (!value) return false;
  if (hasScheme(value)) return !/\s/.test(value);
  if (/\s/.test(value)) return false;
  if (IPV4_RE.test(value) || LOCALHOST_RE.test(value)) return true;
  if (HOSTLIKE_RE.test(value) || SINGLE_WORD_DOMAIN_RE.test(value)) return true;
  return false;
}

/** Asset host used by internal pages so relative Vite asset URLs resolve. */
export const INTERNAL_ASSET_HOST = 'internal';

export function parseInternalUrl(url: string): { page: string; query: URLSearchParams; isAsset: boolean } | null {
  if (!/^feverdream:\/\//i.test(url)) return null;
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    if (host === INTERNAL_ASSET_HOST) {
      if (u.pathname.startsWith('/assets/') || u.pathname === '/favicon.ico' || u.pathname === '/favicon.svg') {
        return { page: '', query: new URLSearchParams(), isAsset: true };
      }
      const page = u.pathname.replace(/^\/+/, '').split('/')[0].toLowerCase() || 'newtab';
      return { page, query: u.searchParams, isAsset: false };
    }
    return { page: host, query: u.searchParams, isAsset: false };
  } catch {
    return null;
  }
}

const SHELL_DOCS = new Set(['index.html', 'index.internal.html']);

/**
 * Tabs load internal pages through a shell document,
 *   feverdream://internal/index.internal.html?url=feverdream%3A%2F%2Fsettings
 * so assets resolve relative to a common base. Map that back to the logical
 * page URL (`feverdream://settings`) and accept it as an internal URL too.
 */
export function logicalInternalUrl(url: string): { page: string; url: string } | null {
  const parsed = parseInternalUrl(url);
  if (!parsed || parsed.isAsset) return null;
  if (SHELL_DOCS.has(parsed.page)) {
    const inner = parsed.query.get('url') || '';
    const innerParsed = parseInternalUrl(inner);
    if (innerParsed && !innerParsed.isAsset && innerParsed.page) {
      return { page: innerParsed.page, url: inner };
    }
    return null;
  }
  // Unknown feverdream:// hosts map back to their logical URL too so the tab
  // keeps a stable address while the renderer draws its UnknownPage screen.
  return parsed.page ? { page: parsed.page, url } : null;
}

export function isInternalUrl(url: string): boolean {
  const parsed = parseInternalUrl(url);
  if (!parsed || parsed.isAsset) return false;
  if (SHELL_DOCS.has(parsed.page)) {
    const inner = parsed.query.get('url') || '';
    return /^feverdream:\/\//i.test(inner);
  }
  return INTERNAL_PAGES.has(parsed.page);
}

export function internalPageOf(url: string): { page: string; query: URLSearchParams } | null {
  const parsed = parseInternalUrl(url);
  if (!parsed || parsed.isAsset) return null;
  return { page: parsed.page, query: parsed.query };
}

export function resolveAddress(
  input: string,
  settings?: Pick<Settings, 'searchEngineId' | 'customSearchUrl' | 'homepage'>,
): { url: string; isSearch: boolean } {
  const value = input.trim();
  if (!value) return { url: settings?.homepage || 'feverdream://newtab', isSearch: false };

  if (/^feverdream:/i.test(value)) {
    const normalized = value.startsWith('feverdream://') ? value : value.replace(/^feverdream:/i, 'feverdream://');
    const page = normalized.replace(/^feverdream:\/\//i, '').split(/[/?#]/)[0].toLowerCase() || 'newtab';
    // Unknown feverdream:// pages stay internal so the renderer can show its
    // "Unknown FeverDream page" screen instead of silently searching the web.
    return { url: normalized, isSearch: false };
  }
  if (/^(about|chrome|brave):/i.test(value)) return { url: value, isSearch: false };
  if (hasScheme(value) && !/\s/.test(value)) return { url: value, isSearch: false };
  if (looksLikeUrl(value)) {
    if (LOCALHOST_RE.test(value) || IPV4_RE.test(value)) return { url: `http://${value}`, isSearch: false };
    return { url: `https://${value}`, isSearch: false };
  }
  return { url: searchUrlFor(value, settings), isSearch: true };
}

export function normalizeNavUrl(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) return 'feverdream://newtab';
  if (/^feverdream:/i.test(trimmed)) {
    const page = trimmed.replace(/^feverdream:(\/\/)?/i, '').replace(/^\/+/, '').split(/[/?#]/)[0].toLowerCase() || 'newtab';
    const rest = trimmed.replace(/^feverdream:(\/\/)?[a-z]+/i, '');
    // Preserve path, query and fragment: settings deep links such as
    // feverdream://settings#shields rely on the hash surviving navigation.
    const tail = rest.startsWith('/') || rest.startsWith('?') || rest.startsWith('#') ? rest : '';
    return `feverdream://${page}${tail}`;
  }
  if (hasScheme(trimmed)) return trimmed;
  return resolveAddress(trimmed).url;
}

export function urlOrigin(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
}

export function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

export function formatAddressForDisplay(url: string): string {
  if (!url) return '';
  try {
    const u = new URL(url);
    if (u.protocol === 'https:' && u.pathname === '/' && !u.search && !u.hash) return u.hostname.replace(/^www\./, '');
    return url;
  } catch {
    return url;
  }
}

export function domainOf(url: string): string {
  const host = hostnameOf(url);
  if (!host) return '';
  // eTLD+1 heuristic (good enough for vault matching/autofill)
  const parts = host.split('.');
  if (parts.length <= 2) return host;
  const twoLevel = new Set(['co.uk', 'com.br', 'com.au', 'co.jp', 'com.mx', 'co.in', 'org.uk', 'net.au', 'com.ar', 'com.tr']);
  const last2 = parts.slice(-2).join('.');
  if (twoLevel.has(last2) && parts.length >= 3) return parts.slice(-3).join('.');
  return last2;
}

export function fuzzyScore(query: string, text: string): number {
  const q = query.toLowerCase().trim();
  const t = text.toLowerCase();
  if (!q) return 0;
  if (t === q) return 1000;
  const idx = t.indexOf(q);
  if (idx === 0) return 800 - t.length * 0.1;
  if (idx > 0) return 600 - idx - t.length * 0.1;
  let qi = 0;
  let score = 0;
  let streak = 0;
  for (let i = 0; i < t.length && qi < q.length; i++) {
    if (t[i] === q[qi]) {
      qi++;
      streak++;
      score += 10 + streak * 2;
    } else {
      streak = 0;
    }
  }
  return qi === q.length ? 200 + score - t.length * 0.05 : 0;
}

export function safeDecodeURI(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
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
