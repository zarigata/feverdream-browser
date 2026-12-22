// Helpers for filter-list persistence: hashing, rule counting, on-disk list
// cache and engine cache keys. Pure Node (no Electron imports) so it can be
// unit-tested directly.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_FILTER_LISTS } from '../shared/defaults';
import type { FilterList } from '../shared/types';

export const LIST_FETCH_TIMEOUT_MS = 15000;

export function isPublicHttpsUrl(value: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(value.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return !(
    host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') ||
    host === '::1' || host.startsWith('::ffff:') ||
    /^(127\.|10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|169\.254\.|0\.|100\.(6[4-9]|[7-9]\d|12[0-7])\.)/.test(host) ||
    /^(fe80|fc00|fd00|ff)/.test(host) || host.includes(':')
  );
}
/** Reject filter-list / resources payloads beyond this (real lists are ≤ a few MB). */
export const MAX_LIST_BYTES = 25 * 1024 * 1024;

/** True when a response declares a body larger than MAX_LIST_BYTES. */
export function declaresOversize(headers: { get(name: string): string | null } | undefined): boolean {
  const len = Number(headers?.get('content-length'));
  return Number.isFinite(len) && len > MAX_LIST_BYTES;
}

export function sha256Hex(data: string | Uint8Array): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

/** Count rule lines: non-empty, not comments (`!`) or metadata (`[`). */
export function countRules(text: string): number {
  let count = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('!') || line.startsWith('[')) continue;
    count++;
  }
  return count;
}

export function listsDirFor(cacheDir: string): string {
  return path.join(cacheDir, 'lists');
}

const safeListId = (id: string) => id.replace(/[^a-z0-9._-]/gi, '_');

export function listCachePath(cacheDir: string, id: string): string {
  // List ids come from trusted defaults, but sanitize anyway.
  return path.join(listsDirFor(cacheDir), `${safeListId(id)}.txt`);
}

export function readCachedList(cacheDir: string, id: string): string | null {
  try {
    const file = listCachePath(cacheDir, id);
    if (!fs.existsSync(file)) return null;
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

export function writeCachedList(cacheDir: string, id: string, text: string): void {
  const file = listCachePath(cacheDir, id);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, file);
}

export function listCacheStamp(cacheDir: string, id: string): { mtimeMs: number; size: number } | null {
  try {
    const stat = fs.statSync(listCachePath(cacheDir, id));
    return { mtimeMs: Math.round(stat.mtimeMs), size: stat.size };
  } catch {
    return null;
  }
}

/**
 * Merge persisted filter-list state over the built-in defaults. Unknown saved
 * entries are kept after the default ones; the default URL/name always wins
 * for known ids so an old cache can't redirect a built-in list elsewhere.
 */
/** Saved stats from disk; impossible values are dropped so the next rebuild recounts. */
function savedStats(s: Partial<FilterList> | undefined): Pick<FilterList, 'sha256' | 'lastUpdated' | 'ruleCount'> {
  return {
    ...(typeof s?.sha256 === 'string' ? { sha256: s.sha256 } : {}),
    ...(Number.isSafeInteger(s?.lastUpdated) && s!.lastUpdated! > 0 ? { lastUpdated: s!.lastUpdated } : {}),
    ...(Number.isSafeInteger(s?.ruleCount) && s!.ruleCount! >= 0 ? { ruleCount: s!.ruleCount } : {}),
  };
}

export function normalizeFilterLists(saved: unknown): FilterList[] {
  const savedById = new Map<string, Partial<FilterList>>();
  if (Array.isArray(saved)) {
    for (const item of saved) {
      if (item && typeof item === 'object' && typeof (item as FilterList).id === 'string') {
        savedById.set((item as FilterList).id, item as Partial<FilterList>);
      }
    }
  }
  const result: FilterList[] = [];
  const seen = new Set<string>();
  for (const def of DEFAULT_FILTER_LISTS) {
    const s = savedById.get(def.id);
    seen.add(def.id);
    result.push({
      id: def.id,
      name: def.name,
      url: def.url,
      enabled: typeof s?.enabled === 'boolean' ? s.enabled : def.enabled,
      default: true,
      ...savedStats(s),
    });
  }
  // Ids sharing a cache file (case-insensitive disks included) would overwrite each other's rules.
  const cacheKeys = new Set(DEFAULT_FILTER_LISTS.map((d) => safeListId(d.id).toLowerCase()));
  for (const [id, s] of savedById) {
    if (seen.has(id)) continue;
    // Saved lists are untrusted: only https on a public host, never loopback,
    // RFC1918, link-local/metadata or .local hosts (SSRF via sync payload).
    if (typeof s.url !== 'string' || !isPublicHttpsUrl(s.url)) continue;
    const key = safeListId(id).toLowerCase();
    if (cacheKeys.has(key)) continue;
    cacheKeys.add(key);
    result.push({
      id,
      name: typeof s.name === 'string' && s.name ? s.name : id,
      url: s.url,
      enabled: typeof s.enabled === 'boolean' ? s.enabled : true,
      default: false,
      ...savedStats(s),
    });
  }
  return result;
}

/**
 * Cache key for the serialized engine: enabled list ids + URLs + on-disk list
 * stamps. Changes whenever the set of lists or their cached contents change.
 */
export function computeEngineKey(cacheDir: string, lists: FilterList[]): string {
  const parts = lists
    .filter((l) => l.enabled)
    .map((l) => ({
      id: l.id,
      url: l.url,
      stamp: listCacheStamp(cacheDir, l.id),
    }));
  return sha256Hex(JSON.stringify(parts));
}

export function persistFilterLists(cacheDir: string, lists: FilterList[]): void {
  try {
    fs.mkdirSync(cacheDir, { recursive: true });
    // Reap orphaned tmp files from interrupted writes (StateFile parity).
    for (const entry of fs.readdirSync(cacheDir)) {
      if (entry.startsWith('filters.json.tmp-')) {
        try { fs.rmSync(path.join(cacheDir, entry), { force: true }); } catch { /* ignore */ }
      }
    }
    const file = path.join(cacheDir, 'filters.json');
    const tmp = `${file}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    fs.writeFileSync(tmp, JSON.stringify(lists, null, 2), 'utf8');
    fs.renameSync(tmp, file);
  } catch {
    /* best-effort persistence */
  }
}

export function loadFilterLists(cacheDir: string): FilterList[] {
  try {
    const file = path.join(cacheDir, 'filters.json');
    if (fs.existsSync(file)) {
      return normalizeFilterLists(JSON.parse(fs.readFileSync(file, 'utf8')));
    }
  } catch {
    /* fall through to defaults */
  }
  return normalizeFilterLists([]);
}
