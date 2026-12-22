// Pure URL/omnibox helpers shared by main and renderer. No Electron imports.
import type { Settings } from './types';
import { DEFAULT_SEARCH_ENGINES } from './defaults';

const SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
const PORT_RE = '(?:\d{1,5})?';
const IPV4_RE = /^(?:\d{1,3}\.){3}\d{1,3}(:\d+)?(\/.*)?$/;
const LOCALHOST_RE = /^localhost(:\d+)?(\/.*)?$/i;
const HOSTLIKE_RE = /^[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?)+\.[a-zA-Z]{2,}(:\d+)?(\/.*)?$/;
const SINGLE_WORD_DOMAIN_RE = /^[a-zA-Z0-9][a-zA-Z0-9-]*\.[a-zA-Z]{2,}(:\d+)?(\/.*)?$/;

const VALID_PORT = /^:\d{1,5}(?:[/?#]|$)/;
const MAX_PORT = 65535;

function validPort(value: string): boolean {
  const idx = value.indexOf(':');
  if (idx < 0) return true;
  if (hasScheme(value)) return true; // scheme, not a port — handled elsewhere
  const raw = value.slice(idx + 1).split(/[/?#]/)[0];
  if (!/^\d+$/.test(raw)) return false; // decimal only: Number('0x50') === 80
  const port = Number(raw);
  return port >= 1 && port <= MAX_PORT;
}

function validIPv4(value: string): boolean {
  const host = value.split(/[:/]/)[0];
  const parts = host.split('.');
  return parts.length === 4 && parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) <= 255);
}

// Bare second-level TLDs (co.uk, com.br) are search terms, not hosts.
const BARE_TLD = new Set(['co.uk', 'com.br', 'com.au', 'co.jp', 'com.mx', 'co.in', 'org.uk', 'net.au', 'com.ar', 'com.tr']);
function isBareTld(value: string): boolean {
  return BARE_TLD.has(value.split(/[:/]/)[0].toLowerCase());
}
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
  if (settings?.searchEngineId === 'custom' && /^https?:\/\/[^\s]+$/i.test(settings.customSearchUrl)) {
    const template = settings.customSearchUrl;
    // The Settings UI documents `%s` as the query placeholder; `{query}` is
    // kept for older saved values. Without a placeholder, append the query.
    if (template.includes('%s')) return template.replaceAll('%s', q);
    if (template.includes('{query}')) return template.replaceAll('{query}', q);
    return template + q;
  }
  const engine =
    DEFAULT_SEARCH_ENGINES.find((e) => e.id === settings?.searchEngineId) ??
    DEFAULT_SEARCH_ENGINES.find((e) => e.id === 'duckduckgo') ??
    DEFAULT_SEARCH_ENGINES[0];
  return engine.searchUrl.replace('{query}', q);
}

// `host:port` (e.g. localhost:3000, example.com:8080/x) looks like a scheme to
// a naive regex because "localhost:" and "example.com:" match scheme grammar.
// Digits after the colon mean it is a port, so defer to the host branch.
function hasScheme(value: string): boolean {
  if (!SCHEME_RE.test(value)) return false;
  // A dotted prefix (example.com:abc) is host:port-ish, not a scheme.
  if (value.slice(0, value.indexOf(':')).includes('.')) return false;
  const rest = value.slice(value.indexOf(':') + 1);
  return !/^\d+(?:[/?#]|$)/.test(rest);
}

// Validate the authority of an explicit-scheme URL (http://localhost:abc,
// http://256.1.1.1/, feverdream://x:99999/): port bounds and IPv4 octets are
// only checked in the host branches of looksLikeUrl, so scheme inputs need
// their own guard or invalid URLs reach Chromium verbatim.
function validAuthority(value: string): boolean {
  const m = value.match(/^[a-z][a-z0-9+.-]*:\/\/([^/?#]+)/i);
  if (!m) return true; // opaque scheme (mailto:, magnet:) — no authority
  const authority = m[1].replace(/^[^@]*@/, ''); // strip userinfo
  const portOk = (host: string): boolean => {
    const idx = host.indexOf(':');
    if (idx < 0) return true;
    const raw = host.slice(idx + 1).split(/[/?#]/)[0];
    // Decimal digits only: Number('0x50') === 80 and Number('') === 0
    // would otherwise smuggle invalid ports past the bounds check.
    if (!/^\d+$/.test(raw)) return false;
    const port = Number(raw);
    return port >= 1 && port <= MAX_PORT;
  };
  if (authority.startsWith('[')) {
    const end = authority.indexOf(']');
    if (end < 0) return false;
    const rest = authority.slice(end + 1);
    return !rest || (rest.startsWith(':') && portOk('[' + rest));
  }
  return portOk(authority) && (!IPV4_RE.test(authority) || validIPv4(authority));
}

export function looksLikeUrl(input: string): boolean {
  const value = input.trim();
  if (!value) return false;
  if (hasScheme(value)) {
    // Single-label prefix with a non-numeric remainder (localhost:abc,
    // intranet:abc) is a host:port typo, not a scheme — it would otherwise
    // navigate verbatim and hit Chromium's unknown-scheme error.
    const rest = value.slice(value.indexOf(':') + 1);
    if (!/^\d+(?:[/?#]|$)/.test(rest) && !/^(https?|file|about|data|view-source|feverdream|mailto|tel|sms|magnet|webcal|irc|ircs|spotify|steam|discord|slack):/i.test(value)) {
      return false;
    }
    // http(s)://localhost:abc — a non-numeric port in the authority is
    // still a typo, not a valid URL.
    if (/^https?:\/\//i.test(value)) {
      // validAuthority handles bracketed IPv6 (unclosed brackets, bad
      // ports after ']') as well as host:port; skip nothing.
      if (!validAuthority(value)) return false;
    }
    return !/\s/.test(value);
  }
  if (/\s/.test(value)) return false;
  if (IPV4_RE.test(value)) return validIPv4(value) && validPort(value);
  if (LOCALHOST_RE.test(value)) return validPort(value);
  if (HOSTLIKE_RE.test(value) || SINGLE_WORD_DOMAIN_RE.test(value)) return validPort(value) && !isBareTld(value);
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
    // Invalid authorities (feverdream://x:99999/, feverdream://x:abc) are search text.
    if (!validAuthority(normalized) || /\s/.test(value)) return { url: searchUrlFor(value, settings), isSearch: true };
    return { url: normalized, isSearch: false };
  }
  if (/^(about|chrome|brave):/i.test(value)) return { url: value, isSearch: false };
  if (hasScheme(value) && !/\s/.test(value) && looksLikeUrl(value) && validAuthority(value)) {
    // Dangerous schemes never navigate: search them instead. The main
    // process blocks them again (url-policy), defense in depth. `data:` is
    // allowed for web-app assets (img/font) but typing one in the omnibox
    // would open a scriptable document, so search it instead.
    if (/^(javascript|vbscript|file|data):/i.test(value)) return { url: searchUrlFor(value, settings), isSearch: true };
    return { url: value, isSearch: false };
  }
  if (looksLikeUrl(value)) {
    if (LOCALHOST_RE.test(value) || IPV4_RE.test(value)) return { url: `http://${value}`, isSearch: false };
    return { url: `https://${value}`, isSearch: false };
  }
  // Bare IPv6 literal ([::1]:3000/x): an address like bare IPv4, not search text.
  if (/^\[[0-9a-f:.]+\](:\d+)?([/?#]\S*)?$/i.test(value) && validAuthority(`http://${value}`)) {
    return { url: `http://${value}`, isSearch: false };
  }
  return { url: searchUrlFor(value, settings), isSearch: true };
}

export function normalizeNavUrl(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) return 'feverdream://newtab';
  if (/^feverdream:/i.test(trimmed)) {
    const page = trimmed.replace(/^feverdream:(\/\/)?/i, '').replace(/^\/+/, '').split(/[/?#]/)[0].toLowerCase() || 'newtab';
    const rest = trimmed.replace(/^feverdream:(\/\/)?[a-z]*/i, '');
    // Preserve path, query and fragment: settings deep links such as
    // feverdream://settings#shields rely on the hash surviving navigation.
    const tail = rest.startsWith('/') || rest.startsWith('?') || rest.startsWith('#') ? rest : '';
    return `feverdream://${page}${tail}`;
  }
  // Delegate scheme handling to resolveAddress so host:port typos
  // (localhost:abc) and dangerous schemes never reach Chromium verbatim.
  return resolveAddress(trimmed).url;
}

export function urlOrigin(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
}

/**
 * SSRF guard for URLs taken from synced or saved data: loopback, private, link-local,
 * CGNAT, metadata and *.local hosts, plus every IPv6 literal. Trailing dots are
 * stripped first ("localhost." resolves like "localhost").
 */
export function isPrivateHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  return (
    host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') ||
    host === '::1' || host.startsWith('::ffff:') ||
    /^(127\.|10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|169\.254\.|0\.|100\.(6[4-9]|[7-9]\d|12[0-7])\.)/.test(host) ||
    /^(fe80|fc00|fd00|ff)/.test(host) || host.includes(':')
  );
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
  const host = hostnameOf(url).replace(/\.$/, ''); // trailing dot = FQDN root, same host
  if (!host) return '';
  // IPs, localhost and single-label hosts are their own domain — the
  // eTLD+1 heuristic would collapse 127.0.0.1 -> "0.1" and cross-match
  // unrelated addresses in vault autofill.
  if (/^(\d{1,3}\.){3}\d{1,3}$/.test(host) || host === 'localhost' || !host.includes('.')) return host;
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
  let i = 0;
  let value = bytes;
  // Pick the unit after rounding so 1048575 shows "1.0 MB", not "1024.0 KB".
  while (i < units.length - 1 && Number(value.toFixed(i === 0 ? 0 : 1)) >= 1024) {
    value /= 1024;
    i++;
  }
  return `${value.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const s = Math.floor(seconds % 60);
  const m = Math.floor((seconds / 60) % 60);
  const h = Math.floor(seconds / 3600);
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** First http(s)/feverdream URL in a launch argv (OS "open link with" / default browser). */
export function launchUrlArg(argv: readonly string[]): string | null {
  return argv.find((a) => typeof a === 'string' && (/^https?:\/\//i.test(a) || /^feverdream:\/\//i.test(a))) ?? null;
}

/** A failed load shows feverdream://error?url=…; persist the page the user was on so restore retries it. */
export function restorableUrl(url: string): string {
  if (!url.startsWith('feverdream://error?')) return url;
  try {
    const target = new URL(url).searchParams.get('url');
    return target && /^https?:\/\//i.test(target) ? target : url;
  } catch {
    return url;
  }
}

/** Error details for the error page, which tabs load as index.internal.html?url=feverdream%3A%2F%2Ferror%3F… */
export function errorPageInfo(search: string): { url: string; code: string; desc: string } {
  let params = new URLSearchParams(search);
  const logical = params.get('url');
  if (logical && /^feverdream:\/\/error\b/i.test(logical)) {
    try {
      params = new URL(logical).searchParams;
    } catch {
      /* keep the outer params */
    }
  }
  return { url: params.get('url') || '', code: params.get('code') || '-105', desc: params.get('desc') || 'ERR_NAME_NOT_RESOLVED' };
}
