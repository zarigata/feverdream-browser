// Browsing history repository backed by the `history` table.
import { randomUUID } from 'node:crypto';
import type { AppContext, HistoryRepoContract } from './contracts';
import type { HistoryEntry } from '../shared/types';
import { rustCore } from './rust-core';

interface HistoryRow {
  id: string;
  url: string;
  title: string;
  favicon: string | null;
  visited_at: number;
  visit_count: number;
  transition: string | null;
}

/** Visits to the same URL within this window collapse into one row. */
const DEDUPE_WINDOW_MS = 60 * 60 * 1000;

function rowToEntry(row: HistoryRow): HistoryEntry {
  return {
    id: row.id,
    url: row.url,
    title: row.title ?? '',
    favicon: row.favicon ?? null,
    visitedAt: row.visited_at,
    visitCount: row.visit_count,
    transition: row.transition ?? undefined,
  };
}

/**
 * Canonical history key: scheme + host lowercased, default port dropped,
 * path/query/hash preserved verbatim. Chromium reports some URLs with an
 * uppercase scheme/host; keying on the raw string would split one page
 * into multiple rows and miss title updates.
 */
export function historyKey(raw: string): string | null {
  const native = rustCore();
  if (native) return native.historyKey(raw);
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return `${u.protocol}//${u.host}${u.pathname}${u.search}${u.hash}`;
  } catch {
    return null;
  }
}

function isRecordableUrl(raw: string): boolean {
  const url = (raw ?? '').trim();
  if (!url) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  // feverdream internal pages (all use the feverdream: protocol) are never stored.
  if (url.toLowerCase().startsWith('feverdream:')) return false;
  return true;
}

export interface HistoryRepoOptions {
  onChanged?: () => void;
}

export class HistoryRepo implements HistoryRepoContract {
  private readonly ctx: AppContext;
  private readonly opts: HistoryRepoOptions;

  constructor(ctx: AppContext, opts: HistoryRepoOptions = {}) {
    this.ctx = ctx;
    this.opts = opts;
  }

  private get db() {
    return this.ctx.db;
  }

  private notify(): void {
    try {
      this.opts.onChanged?.();
    } catch (err) {
      console.error('[history] onChanged failed', err);
    }
  }

  add(input: { url: string; title: string; favicon?: string | null; transition?: string }): void {
    const url = (input.url ?? '').trim();
    const key = historyKey(url);
    if (!key) return;
    const now = Date.now();
    const title = input.title ?? '';
    const favicon = input.favicon ?? null;
    const transition = input.transition ?? 'link';

    const latest =
      this.db.get<HistoryRow>(
        'SELECT id, url, title, favicon, visited_at, visit_count, transition FROM history WHERE url = ? ORDER BY visited_at DESC LIMIT 1',
        key,
      ) ??
      // Rows written before canonical keys existed may store the raw form.
      this.db.get<HistoryRow>(
        'SELECT id, url, title, favicon, visited_at, visit_count, transition FROM history WHERE url = ? ORDER BY visited_at DESC LIMIT 1',
        url,
      );
    if (latest && now - latest.visited_at <= DEDUPE_WINDOW_MS) {
      this.db.run(
        'UPDATE history SET title = ?, favicon = ?, visit_count = visit_count + 1, visited_at = ?, transition = ? WHERE id = ?',
        title || latest.title,
        favicon ?? latest.favicon,
        now,
        transition,
        latest.id,
      );
    } else {
      // Store the canonical key, not the raw input: lookups match by key, so
      // a first visit typed as `https://example.com:443/` would otherwise be
      // invisible to every later variant (case/port) and dedupe would fail.
      this.db.run(
        'INSERT INTO history (id, url, title, favicon, visited_at, visit_count, transition) VALUES (?, ?, ?, ?, ?, ?, ?)',
        randomUUID(),
        key,
        title,
        favicon,
        now,
        1,
        transition,
      );
    }
    this.notify();
  }

  /** Fill in the page title once the document reports it (history is recorded
   *  at commit time, before the title is known). */
  updateTitle(url: string, title: string): void {
    const cleanUrl = historyKey(url ?? '');
    const cleanTitle = (title ?? '').trim();
    if (!cleanTitle || !cleanUrl) return;
    const latest =
      this.db.get<HistoryRow>(
        'SELECT id, title FROM history WHERE url = ? ORDER BY visited_at DESC LIMIT 1',
        cleanUrl,
      ) ??
      this.db.get<HistoryRow>(
        'SELECT id, title FROM history WHERE url = ? ORDER BY visited_at DESC LIMIT 1',
        (url ?? '').trim(),
      );
    if (!latest || latest.title === cleanTitle) return;
    this.db.run('UPDATE history SET title = ? WHERE id = ?', cleanTitle, latest.id);
    this.notify();
  }

  /**
   * Bound a caller-supplied LIMIT/OFFSET. Non-finite values (NaN/Infinity)
   * would otherwise reach SQLite as a datatype mismatch and reject the IPC
   * call, so fall back to the default instead.
   */
  private boundCount(raw: unknown, fallback: number): number {
    if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback;
    return Math.max(0, Math.floor(raw));
  }

  recent(opts?: { limit?: number; offset?: number }): HistoryEntry[] {
    const limit = this.boundCount(opts?.limit, 200);
    const offset = this.boundCount(opts?.offset, 0);
    const rows = this.db.all<HistoryRow>(
      'SELECT id, url, title, favicon, visited_at, visit_count, transition FROM history ORDER BY visited_at DESC LIMIT ? OFFSET ?',
      limit,
      offset,
    );
    return rows.map(rowToEntry);
  }

  search(query: string, limit = 50): HistoryEntry[] {
    const q = (query ?? '').trim();
    const max = this.boundCount(limit, 50);
    if (!q) return this.recent({ limit: max });
    const pattern = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const rows = this.db.all<HistoryRow>(
      `SELECT id, url, title, favicon, visited_at, visit_count, transition FROM history
       WHERE url LIKE ? ESCAPE '\\' OR title LIKE ? ESCAPE '\\'
       ORDER BY visited_at DESC LIMIT ?`,
      pattern,
      pattern,
      max,
    );
    return rows.map(rowToEntry);
  }

  remove(id: string): void {
    this.db.run('DELETE FROM history WHERE id = ?', id);
    this.notify();
  }

  removeRange(start: number, end: number): number {
    const res = this.db.run('DELETE FROM history WHERE visited_at >= ? AND visited_at <= ?', start, end);
    this.notify();
    return res.changes;
  }

  clearRangeInRange(start: number, end: number): number {
    return this.removeRange(start, end);
  }

  clear(): void {
    this.db.run('DELETE FROM history');
    this.notify();
  }

  all(): HistoryEntry[] {
    const rows = this.db.all<HistoryRow>(
      'SELECT id, url, title, favicon, visited_at, visit_count, transition FROM history ORDER BY visited_at DESC',
    );
    return rows.map(rowToEntry);
  }

  /**
   * Import helper: apply the original timestamp/visit count for the most recent
   * row of `url` (used by the browser importer to preserve Chrome history).
   */
  applyImportedTimestamp(url: string, visitedAt: number, visitCount: number): void {
    const latest = this.db.get<{ id: string }>(
      'SELECT id FROM history WHERE url = ? ORDER BY visited_at DESC LIMIT 1',
      historyKey(url) ?? url,
    );
    if (!latest) return;
    this.db.run(
      'UPDATE history SET visited_at = ?, visit_count = ? WHERE id = ?',
      visitedAt,
      Math.max(1, Math.floor(visitCount)),
      latest.id,
    );
  }
}
