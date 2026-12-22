// Bookmarks repository backed by the `bookmarks` table, plus Netscape HTML
// import/export and replaceAll() for sync.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { AppContext, BookmarksRepoContract } from './contracts';
import type { Bookmark, ImportSummary } from '../shared/types';

interface BookmarkRow {
  id: string;
  url: string;
  title: string;
  favicon: string | null;
  folder: string | null;
  sort_order: number;
  created_at: number;
  updated_at: number;
}

const BLOCKED_BOOKMARK_SCHEMES = /^(javascript|vbscript|data|file|place):/i;
/**
 * Canonical bookmark key for dedupe/lookup only: scheme + host lowercased,
 * default port dropped, path/query/hash verbatim. Stored rows keep their
 * original form; lookups try the key first, then the raw string for rows
 * written before canonical keys existed.
 */
export function bookmarkKey(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return `${u.protocol}//${u.host}${u.pathname}${u.search}${u.hash}`;
  } catch {
    return null;
  }
}

export function isSafeBookmarkUrl(url: string): boolean {
  return typeof url === 'string' && url.trim().length > 0 && !BLOCKED_BOOKMARK_SCHEMES.test(url.trim());
}

function rowToBookmark(row: BookmarkRow): Bookmark {
  return {
    id: row.id,
    url: row.url,
    title: row.title ?? '',
    favicon: row.favicon ?? null,
    folder: row.folder ?? null,
    order: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function decodeEntities(s: string): string {
  // Single pass so `&amp;lt;` decodes to the literal `&lt;`, never to `<`.
  return s.replace(/&(quot|#39|#x27|apos|lt|gt|amp|#\d+|#x[0-9a-f]+);/gi, (m, e: string) => {
    const k = e.toLowerCase();
    if (k === 'quot') return '"';
    if (k === 'apos' || k === '#39' || k === '#x27') return "'";
    if (k === 'lt') return '<';
    if (k === 'gt') return '>';
    if (k === 'amp') return '&';
    const code = k.startsWith('#x') ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
    // Surrogates (0xD800-0xDFFF) are not scalar values: String.fromCodePoint
    // would silently substitute U+FFFD. Keep the literal entity instead.
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
      ? String.fromCodePoint(code)
      : m;
  });
}

interface HtmlToken {
  type: 'open' | 'close' | 'text' | 'other';
  name: string;
  raw: string;
  text: string;
}

// Quote-aware tokenizer: `>` inside quoted attributes or comments does not end
// a tag, unlike a naive /<[^>]+>/ scan.
function tokenizeHtml(html: string): HtmlToken[] {
  const tokens: HtmlToken[] = [];
  let i = 0;
  const n = html.length;
  while (i < n) {
    const lt = html.indexOf('<', i);
    if (lt === -1) {
      tokens.push({ type: 'text', name: '', raw: html.slice(i), text: html.slice(i) });
      break;
    }
    if (lt > i) {
      const text = html.slice(i, lt);
      tokens.push({ type: 'text', name: '', raw: text, text });
    }
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      i = end === -1 ? n : end + 3;
      continue;
    }
    if (html.startsWith('<!', lt) || html.startsWith('<?', lt)) {
      const end = html.indexOf('>', lt + 2);
      i = end === -1 ? n : end + 1;
      continue;
    }
    let j = lt + 1;
    let quote: string | null = null;
    while (j < n) {
      const ch = html[j];
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        break;
      }
      j++;
    }
    if (j >= n) {
      tokens.push({ type: 'text', name: '', raw: html.slice(lt), text: html.slice(lt) });
      break;
    }
    const raw = html.slice(lt, j + 1);
    const inner = raw.slice(1, -1).trim();
    if (inner.startsWith('/')) {
      tokens.push({ type: 'close', name: inner.slice(1).trim().toLowerCase(), raw, text: '' });
    } else {
      const m = /^([a-zA-Z][a-zA-Z0-9:-]*)/.exec(inner);
      if (!m) {
        tokens.push({ type: 'text', name: '', raw, text: raw });
      } else {
        tokens.push({ type: 'open', name: m[1].toLowerCase(), raw, text: '' });
      }
    }
    i = j + 1;
  }
  return tokens;
}

// Parse Netscape bookmark HTML anchors in document order. Folders come from
// standard `<DT><H3>Folder</H3><DL>...</DL>` nesting, with the legacy `FOLDER`
// attribute as a fallback for files written by older FeverDream builds.
// Anchors without a closing `</A>` are ignored (as before) so a truncated
// entry cannot swallow the next anchor.
function parseBookmarkAnchors(html: string): { raw: string; title: string; folder: string | null }[] {
  const out: { raw: string; title: string; folder: string | null }[] = [];
  const dlStack: (string | null)[] = [];
  let pendingFolder: string | null = null;
  let h3: string | null = null;
  let anchor: { raw: string; text: string } | null = null;
  const currentFolder = (): string | null => {
    for (let k = dlStack.length - 1; k >= 0; k--) {
      if (dlStack[k]) return dlStack[k];
    }
    return null;
  };
  for (const t of tokenizeHtml(html)) {
    if (t.type === 'open') {
      if (t.name === 'dl') {
        dlStack.push(pendingFolder);
        pendingFolder = null;
      } else if (t.name === 'h3') {
        h3 = '';
      } else if (t.name === 'a') {
        // An unclosed previous anchor is discarded.
        anchor = { raw: t.raw, text: '' };
      }
    } else if (t.type === 'close') {
      if (t.name === 'dl') {
        dlStack.pop();
      } else if (t.name === 'h3' && h3 !== null) {
        pendingFolder = decodeEntities(h3).trim() || null;
        h3 = null;
      } else if (t.name === 'a' && anchor) {
        const title = decodeEntities(anchor.text).trim();
        out.push({ raw: anchor.raw, title, folder: currentFolder() });
        anchor = null;
      }
    } else if (t.type === 'text') {
      if (h3 !== null) h3 += t.text;
      if (anchor) anchor.text += t.text;
    }
  }
  return out;
}

function attr(tag: string, name: string): string | null {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const m = re.exec(tag);
  if (!m) return null;
  return decodeEntities(m[1] ?? m[2] ?? m[3] ?? '');
}

function timestampForFilename(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
}

export interface BookmarksRepoOptions {
  onChanged?: () => void;
  downloadsDir?: string;
}

export class BookmarksRepo implements BookmarksRepoContract {
  private readonly ctx: AppContext;
  private readonly opts: BookmarksRepoOptions;

  constructor(ctx: AppContext, opts: BookmarksRepoOptions = {}) {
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
      console.error('[bookmarks] onChanged failed', err);
    }
  }

  list(): Bookmark[] {
    const rows = this.db.all<BookmarkRow>(
      'SELECT id, url, title, favicon, folder, sort_order, created_at, updated_at FROM bookmarks ORDER BY sort_order ASC, created_at ASC',
    );
    return rows.map(rowToBookmark);
  }

  add(input: { url: string; title: string; folder?: string | null; favicon?: string | null }): Bookmark {
    if (!isSafeBookmarkUrl(input.url ?? '')) throw new Error('Unsafe bookmark URL');
    const url = input.url.trim();
    const existing = this.findByUrl(url);
    if (existing) {
      const title = input.title ?? existing.title;
      const favicon = input.favicon !== undefined ? input.favicon : existing.favicon;
      const folder = input.folder !== undefined ? input.folder : existing.folder;
      this.db.run(
        'UPDATE bookmarks SET url = ?, title = ?, favicon = ?, folder = ?, updated_at = ? WHERE id = ?',
        bookmarkKey(url) ?? existing.url,
        title,
        favicon ?? null,
        folder ?? null,
        Date.now(),
        existing.id,
      );
      this.notify();
      return this.findById(existing.id) ?? existing;
    }

    const now = Date.now();
    const id = randomUUID();
    const row = this.db.get<{ next: number | null }>('SELECT MAX(sort_order) AS next FROM bookmarks');
    const order = (row?.next ?? -1) + 1;
    // Store the canonical key, not the raw input: findByUrl matches by key,
    // so a first add via `https://example.com:443/` would otherwise be
    // invisible to later case/port variants and duplicate.
    const storedUrl = bookmarkKey(url) ?? url;
    this.db.run(
      'INSERT INTO bookmarks (id, url, title, favicon, folder, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      id,
      storedUrl,
      input.title ?? '',
      input.favicon ?? null,
      input.folder ?? null,
      order,
      now,
      now,
    );
    this.notify();
    return {
      id,
      url: storedUrl,
      title: input.title ?? '',
      favicon: input.favicon ?? null,
      folder: input.folder ?? null,
      order,
      createdAt: now,
      updatedAt: now,
    };
  }

  remove(id: string): void {
    this.db.run('DELETE FROM bookmarks WHERE id = ?', id);
    this.notify();
  }

  update(id: string, patch: Partial<Pick<Bookmark, 'url' | 'title' | 'folder' | 'order' | 'favicon'>>): Bookmark | null {
    const current = this.findById(id);
    if (!current) return null;
    const rawUrl = patch.url !== undefined ? patch.url.trim() : current.url;
    if (!isSafeBookmarkUrl(rawUrl)) return current;
    const url = bookmarkKey(rawUrl) ?? rawUrl;
    const title = patch.title !== undefined ? patch.title : current.title;
    const folder = patch.folder !== undefined ? patch.folder : current.folder;
    const favicon = patch.favicon !== undefined ? patch.favicon : current.favicon;
    const order = patch.order !== undefined && Number.isFinite(patch.order) ? Math.max(0, Math.floor(patch.order)) : current.order;
    const now = Date.now();
    // The unique index on url would reject a collision with another bookmark; keep the update safe.
    const clash = this.findByUrl(url);
    if (clash && clash.id !== id) {
      return current;
    }
    this.db.run(
      'UPDATE bookmarks SET url = ?, title = ?, folder = ?, favicon = ?, sort_order = ?, updated_at = ? WHERE id = ?',
      url,
      title,
      folder ?? null,
      favicon ?? null,
      order,
      now,
      id,
    );
    this.notify();
    return this.findById(id);
  }

  reorder(ids: string[]): void {
    // Only a full permutation of existing ids may renumber: a partial or
    // foreign list would leave omitted rows on stale sort_order values and
    // create duplicate orders (unlike tabs.reorder, which guards this).
    const existing = this.list().map((b) => b.id);
    if (ids.length !== existing.length || new Set(ids).size !== ids.length || !ids.every((id) => existing.includes(id))) return;
    this.db.tx(() => {
      const now = Date.now();
      ids.forEach((id, index) => {
        this.db.run('UPDATE bookmarks SET sort_order = ?, updated_at = ? WHERE id = ?', index, now, id);
      });
    });
    this.notify();
  }

  findByUrl(url: string): Bookmark | null {
    const trimmed = url.trim();
    const key = bookmarkKey(trimmed);
    if (!key) return null;
    // Fast path: stored rows are canonical since the key normalization fix.
    const direct = this.db.get<BookmarkRow>(
      'SELECT id, url, title, favicon, folder, sort_order, created_at, updated_at FROM bookmarks WHERE url = ?',
      key,
    );
    if (direct) return rowToBookmark(direct);
    // Legacy rows may store the raw URL form. A per-miss scan made every
    // star check / import O(n) with a URL parse per row, so canonicalize them
    // once; only rows whose key is already taken stay legacy (tracked here).
    if (!this.legacyIndex) {
      this.legacyIndex = this.canonicalizeLegacyRows();
      const migrated = this.db.get<BookmarkRow>(
        'SELECT id, url, title, favicon, folder, sort_order, created_at, updated_at FROM bookmarks WHERE url = ?',
        key,
      );
      if (migrated) return rowToBookmark(migrated);
    }
    const legacyId = this.legacyIndex.get(key);
    return legacyId ? this.findById(legacyId) : null;
  }

  private legacyIndex: Map<string, string> | null = null;

  private canonicalizeLegacyRows(): Map<string, string> {
    const left = new Map<string, string>();
    const rows = this.db.all<{ id: string; url: string }>('SELECT id, url FROM bookmarks');
    for (const r of rows) {
      const key = bookmarkKey(r.url);
      if (!key || key === r.url) continue;
      try {
        this.db.run('UPDATE bookmarks SET url = ? WHERE id = ?', key, r.id);
      } catch {
        if (!left.has(key)) left.set(key, r.id);
      }
    }
    return left;
  }

  private findById(id: string): Bookmark | null {
    const row = this.db.get<BookmarkRow>(
      'SELECT id, url, title, favicon, folder, sort_order, created_at, updated_at FROM bookmarks WHERE id = ?',
      id,
    );
    return row ? rowToBookmark(row) : null;
  }

  async exportFile(dest?: string): Promise<string | null> {
    const bookmarks = this.list();
    const lines: string[] = [
      '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
      '<!-- This is an automatically generated file.',
      '     It will be read and overwritten.',
      '     DO NOT EDIT! -->',
      '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
      '<TITLE>Bookmarks</TITLE>',
      '<H1>Bookmarks</H1>',
      '<DL><p>',
    ];
    const entry = (b: Bookmark, indent: string) => {
      const added = Math.floor(b.createdAt / 1000);
      lines.push(`${indent}<DT><A HREF="${escapeHtml(b.url)}" ADD_DATE="${added}">${escapeHtml(b.title || b.url)}</A>`);
    };
    // Unfiled bookmarks live directly under the root <DL>; each folder is a
    // standard <DT><H3> + nested <DL> block (readable by Chrome, Firefox and
    // this app's importer). Within-folder order follows the stored order.
    const folders = new Map<string, Bookmark[]>();
    for (const b of bookmarks) {
      const name = b.folder?.trim();
      if (!name) {
        entry(b, '    ');
        continue;
      }
      const arr = folders.get(name);
      if (arr) arr.push(b);
      else folders.set(name, [b]);
    }
    for (const [name, items] of folders) {
      lines.push(`    <DT><H3>${escapeHtml(name)}</H3>`);
      lines.push('    <DL><p>');
      for (const b of items) entry(b, '        ');
      lines.push('    </DL><p>');
    }
    lines.push('</DL><p>', '');
    const html = lines.join('\n');

    let target = dest;
    if (!target) {
      const downloads = this.opts.downloadsDir ?? path.join(os.homedir(), 'Downloads');
      const filename = `feverdream-bookmarks-${timestampForFilename()}.html`;
      target = path.join(downloads, filename);
    }
    try {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, html, 'utf8');
      return target;
    } catch (err) {
      console.error('[bookmarks] export failed:', (err as Error).message);
      return null;
    }
  }

  async importFromHtml(filePath?: string): Promise<ImportSummary> {
    const summary: ImportSummary = { passwords: 0, bookmarks: 0, history: 0, settings: 0, skipped: 0, errors: [] };
    let source = filePath;
    if (!source) {
      const fallback = path.join(os.homedir(), 'Downloads', 'bookmarks.html');
      if (fs.existsSync(fallback)) source = fallback;
      else {
        summary.errors.push('No bookmarks HTML file selected or found in Downloads.');
        return summary;
      }
    }
    let html: string;
    try {
      // A real export is a few hundred KB; refuse absurd files before slurping.
      if (fs.statSync(source).size > 32 * 1024 * 1024) {
        summary.errors.push('Bookmarks file is too large (over 32 MB).');
        return summary;
      }
      html = fs.readFileSync(source, 'utf8');
    } catch (err) {
      summary.errors.push(`Could not read bookmarks file: ${(err as Error).message}`);
      return summary;
    }

    const parsed = parseBookmarkAnchors(html);
    const seen = new Set<string>();
    for (const { raw: openTag, title: parsedTitle, folder: nestedFolder } of parsed) {
      const href = attr(openTag, 'href');
      if (!href || !isSafeBookmarkUrl(href)) {
        summary.skipped++;
        continue;
      }
      const url = bookmarkKey(href) ?? href.trim();
      if (seen.has(url) || this.findByUrl(url)) {
        summary.skipped++;
        continue;
      }
      seen.add(url);
      const title = parsedTitle || url;
      const favicon = attr(openTag, 'icon');
      const folderAttr = nestedFolder ?? attr(openTag, 'folder');
      try {
        this.db.run(
          'INSERT INTO bookmarks (id, url, title, favicon, folder, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          randomUUID(),
          url,
          title,
          favicon && favicon.startsWith('data:') ? favicon : null,
          folderAttr && folderAttr.trim() ? folderAttr.trim() : null,
          this.nextOrder(),
          Date.now(),
          Date.now(),
        );
        summary.bookmarks++;
      } catch (err) {
        summary.errors.push(`Failed to import ${url}: ${(err as Error).message}`);
      }
    }
    if (summary.bookmarks > 0) this.notify();
    return summary;
  }

  private nextOrder(): number {
    const row = this.db.get<{ next: number | null }>('SELECT MAX(sort_order) AS next FROM bookmarks');
    return (row?.next ?? -1) + 1;
  }

  replaceAll(records: Bookmark[]): void {
    this.db.tx(() => {
      const now = Date.now();
      // Dedupe by canonical URL key: a sync payload can repeat one URL under
      // different ids, and the UNIQUE(url) index would abort the whole tx.
      // Only ids actually written below may survive the prune — an unsafe or
      // duplicate record must not keep its previous row alive.
      const seenKeys = new Set<string>();
      const keepIds = new Set<string>();
      for (const rec of records) {
        if (!isSafeBookmarkUrl(rec.url ?? '')) continue;
        const url = bookmarkKey(rec.url) ?? rec.url.trim();
        if (seenKeys.has(url)) continue;
        seenKeys.add(url);
        const id = rec.id || randomUUID();
        keepIds.add(id);
        // NaN binds as NULL and would abort the whole tx on the NOT NULL column.
        const sortOrder = Number.isFinite(rec.order) ? Math.max(0, Math.floor(rec.order)) : 0;
        const createdAt = rec.createdAt || now;
        const updatedAt = rec.updatedAt || now;
        this.db.run(
          `INSERT INTO bookmarks (id, url, title, favicon, folder, sort_order, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             url = excluded.url,
             title = excluded.title,
             favicon = excluded.favicon,
             folder = excluded.folder,
             sort_order = excluded.sort_order,
             created_at = excluded.created_at,
             updated_at = excluded.updated_at`,
          id,
          url,
          rec.title ?? '',
          rec.favicon ?? null,
          rec.folder ?? null,
          sortOrder,
          createdAt,
          updatedAt,
        );
      }
      if (keepIds.size === 0) {
        this.db.run('DELETE FROM bookmarks');
      } else {
        const placeholders = [...keepIds].map(() => '?').join(',');
        this.db.run(`DELETE FROM bookmarks WHERE id NOT IN (${placeholders})`, ...keepIds);
      }
    });
    this.notify();
  }
}
