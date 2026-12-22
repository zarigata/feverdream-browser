// Pure navigation policy shared by the tab manager.
import { parseInternalUrl, isInternalUrl } from '../shared/url';
import { rustCore } from './rust-core';

export const EXTERNAL_PROTOCOLS = new Set([
  'mailto:',
  'tel:',
  'sms:',
  'magnet:',
  'webcal:',
  'irc:',
  'ircs:',
  'spotify:',
  'steam:',
  'discord:',
  'slack:',
]);

// `file:` is blocked so untrusted settings/redirects can never read local disk;
// `data:`/`blob:` stay allowed because web apps open blob URLs (downloads,
// viewers) in tabs and they run in an opaque origin.
const HARD_BLOCKED = new Set(['javascript:', 'vbscript:', 'file:']);

export function isExternalProtocol(url: string): boolean {
  try {
    return EXTERNAL_PROTOCOLS.has(new URL(url).protocol);
  } catch {
    return false;
  }
}

/** True when a tab navigation should be refused outright. */
export function isBlockedNav(url: string): boolean {
  const native = rustCore();
  if (native) return native.isBlockedNav(url);
  try {
    const u = new URL(url);
    if (HARD_BLOCKED.has(u.protocol)) return true;
    if (EXTERNAL_PROTOCOLS.has(u.protocol)) return true;
    if (u.protocol === 'feverdream:') {
      // Internal shell assets and malformed URLs are blocked; unknown page
      // hosts are allowed so the renderer can show its UnknownPage screen.
      const parsed = parseInternalUrl(url);
      return !parsed || parsed.isAsset;
    }
    return false;
  } catch {
    return true;
  }
}

/** Returns a safe URL to load: internal pages stay, external protocols become about:blank. */
export function sanitizeNavUrl(url: string): string {
  return isBlockedNav(url) ? 'about:blank' : url;
}

export function securityForUrl(url: string): 'secure' | 'insecure' | 'internal' | 'unknown' {
  const native = rustCore();
  if (native) return native.securityForUrl(url);
  if (!url) return 'unknown';
  if (isInternalUrl(url)) return 'internal';
  try {
    const u = new URL(url);
    if (u.protocol === 'https:' || u.protocol === 'wss:') return 'secure';
    if (u.protocol === 'http:' || u.protocol === 'ws:') return 'insecure';
    // data: documents are scriptable and blob: is opaque-origin — neither
    // earns a "secure" lock. about:blank is inert.
    if (u.protocol === 'about:') return 'secure';
    return 'unknown';
  } catch {
    return 'unknown';
  }
}
