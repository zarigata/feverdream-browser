// Omnibox suggestions: blends history, bookmarks, open tabs and a direct URL
// interpretation into a ranked list. Pure logic, testable without Electron.
import type { AddressSuggestion } from '../shared/ipc';
import type { Settings } from '../shared/types';
import { fuzzyScore, resolveAddress, hostnameOf, isInternalUrl } from '../shared/url';

export interface SuggestionSource {
  history: { url: string; title: string; favicon?: string | null }[];
  bookmarks: { url: string; title: string; favicon?: string | null }[];
  openTabs: { id: string; url: string; title: string }[];
  shortcuts: { title: string; url: string }[];
}

export function buildSuggestions(query: string, sources: SuggestionSource, settings?: Pick<Settings, 'searchEngineId' | 'customSearchUrl' | 'homepage'>): AddressSuggestion[] {
  const q = query.trim();
  if (!q) return [];
  const seen = new Map<string, AddressSuggestion>();
  const add = (s: AddressSuggestion) => {
    const key = `${s.kind}:${s.url}`;
    const existing = seen.get(key);
    if (!existing || (s.score ?? 0) > (existing.score ?? 0)) seen.set(key, s);
  };

  const resolved = resolveAddress(q, settings);
  const topKind: AddressSuggestion['kind'] = resolved.isSearch ? 'search' : 'url';
  const topTitle = resolved.isSearch
    ? `Search for “${q}”`
    : isInternalUrl(resolved.url)
      ? `Open ${resolved.url}`
      : `Open ${resolved.url.replace(/^https?:\/\//, '')}`;
  add({ kind: topKind, title: topTitle, url: resolved.url, score: 10000 });

  const consider = (kind: AddressSuggestion['kind'], item: { url: string; title: string; favicon?: string | null }, bonus = 0) => {
    // Never suggest a scheme that navigation policy blocks; a tampered
    // history/bookmark row must not become a one-click javascript: URL.
    if (/^(javascript|vbscript|file):/i.test(item.url.trim())) return;
    const display = `${item.title || ''} ${item.url}`;
    const match = fuzzyScore(q, display) + fuzzyScore(q, hostnameOf(item.url)) * 0.5;
    // Bonus ranks matches, it must never create one: a row with no fuzzy
    // hit (e.g. an open tab for query "xyz") must not surface.
    if (match > 0) add({ kind, title: item.title || item.url, url: item.url, favicon: item.favicon ?? null, score: match + bonus });
  };

  for (const t of sources.openTabs) consider('open-tab', t, 400);
  for (const b of sources.bookmarks) consider('bookmark', b, 250);
  for (const s of sources.shortcuts) consider('bookmark', s, 200);
  for (const h of sources.history) consider('history', h, 0);

  // Dedupe by normalized URL: the same page from a shortcut and a bookmark
  // (https://github.com vs https://github.com/) is one row, not two.
  const deduped = new Map<string, AddressSuggestion>();
  for (const s of [...seen.values()].sort((a, b) => (b.score ?? 0) - (a.score ?? 0))) {
    let key = s.url;
    try {
      const u = new URL(s.url);
      key = `${u.protocol}//${u.host}${u.pathname === '/' ? '' : u.pathname}${u.search}${u.hash}`;
    } catch { /* keep raw */ }
    if (!deduped.has(key)) deduped.set(key, s);
  }
  return [...deduped.values()].slice(0, 12);
}
