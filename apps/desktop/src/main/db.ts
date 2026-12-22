// SQLite persistence via Node's built-in `node:sqlite` (Electron 45 ships
// Node 24). One database file in userData: history, bookmarks, downloads,
// tab groups, sidebar apps, vault ciphertext blobs, vault metadata, sync state,
// new-tab shortcuts, site shield overrides and permissions.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { log } from './logger';

export interface VaultRecord {
  id: string;
  collection: string;
  recordId: string;
  ciphertext: string; // base64 envelope
  version: number;
  deleted: boolean;
  updatedAt: number;
  clock: string; // version vector JSON
}

export interface SyncMetaRow {
  key: string;
  value: string;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS history (
  id TEXT PRIMARY KEY,
  url TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  favicon TEXT,
  visited_at INTEGER NOT NULL,
  visit_count INTEGER NOT NULL DEFAULT 1,
  transition TEXT
);
CREATE INDEX IF NOT EXISTS idx_history_url ON history(url);
CREATE INDEX IF NOT EXISTS idx_history_visited ON history(visited_at DESC);
CREATE TABLE IF NOT EXISTS bookmarks (
  id TEXT PRIMARY KEY,
  url TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  favicon TEXT,
  folder TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_bookmarks_url ON bookmarks(url);
CREATE TABLE IF NOT EXISTS downloads (
  id TEXT PRIMARY KEY,
  url TEXT NOT NULL,
  filename TEXT NOT NULL,
  save_path TEXT NOT NULL,
  total_bytes INTEGER NOT NULL DEFAULT 0,
  received_bytes INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL,
  paused INTEGER NOT NULL DEFAULT 0,
  start_time INTEGER NOT NULL,
  end_time INTEGER,
  mime_type TEXT NOT NULL DEFAULT '',
  danger INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS tab_groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  color TEXT NOT NULL,
  collapsed INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sidebar_apps (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  icon TEXT,
  partition TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL,
  notifications INTEGER NOT NULL DEFAULT 0,
  pinned INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS newtab_shortcuts (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  icon TEXT,
  icon_url TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS permissions (
  origin TEXT NOT NULL,
  permission TEXT NOT NULL,
  decision TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (origin, permission)
);
CREATE TABLE IF NOT EXISTS site_shields (
  origin TEXT PRIMARY KEY,
  settings TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS shield_stats (
  origin TEXT PRIMARY KEY,
  blocked_total INTEGER NOT NULL DEFAULT 0,
  ads INTEGER NOT NULL DEFAULT 0,
  trackers INTEGER NOT NULL DEFAULT 0,
  scripts INTEGER NOT NULL DEFAULT 0,
  fingerprints INTEGER NOT NULL DEFAULT 0,
  https_upgrades INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS vault_records (
  id TEXT PRIMARY KEY,
  collection TEXT NOT NULL,
  record_id TEXT NOT NULL,
  ciphertext TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  deleted INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  clock TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_vault_collection ON vault_records(collection, record_id);
CREATE TABLE IF NOT EXISTS sync_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS media_site_prefs (
  site TEXT PRIMARY KEY,
  muted INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS tab_sessions (
  window_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  url TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  favicon TEXT,
  pinned INTEGER NOT NULL DEFAULT 0,
  muted INTEGER NOT NULL DEFAULT 0,
  group_id TEXT,
  PRIMARY KEY (window_id, position)
);
CREATE TABLE IF NOT EXISTS favicons (
  domain TEXT PRIMARY KEY,
  data_url TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
`;

// SQLite corrupt/not-a-database error codes (primary + extended ranges).
function isCorruptionError(err: unknown): boolean {
  const e = err as { errcode?: number; code?: string; message?: string } | null;
  if (!e) return false;
  if (typeof e.errcode === 'number' && (e.errcode === 11 || e.errcode === 26 || (e.errcode & 0xff) === 11 || (e.errcode & 0xff) === 26)) return true;
  return typeof e.message === 'string' && /file is not a database|database disk image is malformed/i.test(e.message);
}

interface OpenedDb {
  raw: DatabaseSync;
  quarantined: string | null;
}

/** Written when a query hits corruption; the next open runs the full page check. */
export const integrityMarkerPath = (dbPath: string) => `${dbPath}.needs-check`;

function openDb(dbPath: string): OpenedDb {
  // A valid header with damaged pages opens fine and only fails on later
  // queries. quick_check reads every page (~0.5 ms/MB on each boot), so it
  // only runs after a session flagged corruption, before anything writes.
  const marker = integrityMarkerPath(dbPath);
  let fullCheck = fs.existsSync(marker);
  const setup = (): DatabaseSync => {
    const raw = new DatabaseSync(dbPath);
    try {
      if (fullCheck) {
        const check = raw.prepare('PRAGMA quick_check(1)').get() as { quick_check?: string } | undefined;
        if (check?.quick_check !== 'ok') throw new Error(`database disk image is malformed (quick_check: ${check?.quick_check ?? 'no result'})`);
      }
      raw.exec('PRAGMA journal_mode = WAL;');
      raw.exec('PRAGMA synchronous = NORMAL;');
      raw.exec('PRAGMA busy_timeout = 3000;');
      raw.exec(SCHEMA);
      return raw;
    } catch (err) {
      // Do not close here: DatabaseSync.close() deletes the -wal/-shm
      // sidecars, and openDb's quarantine step must move them alongside the
      // main file. The handle is abandoned; the file is renamed away below.
      throw err;
    }
  };

  const clearMarker = () => {
    fullCheck = false;
    fs.rmSync(marker, { force: true });
  };
  try {
    const raw = setup();
    clearMarker();
    return { raw, quarantined: null };
  } catch (err) {
    if (!isCorruptionError(err)) throw err;
    // Preserve the unreadable database (and its WAL/SHM sidecars) instead of
    // deleting it, then start fresh so settings/mods/profile remain usable.
    const stamp = `${Date.now()}-${process.pid}`;
    const backup = `${dbPath}.corrupt-${stamp}`;
    try {
      fs.renameSync(dbPath, backup);
    } catch {
      try {
        fs.copyFileSync(dbPath, backup);
        fs.rmSync(dbPath, { force: true });
      } catch {
        throw err;
      }
    }
    for (const suffix of ['-wal', '-shm']) {
      try {
        if (fs.existsSync(dbPath + suffix)) fs.renameSync(dbPath + suffix, `${backup}${suffix}`);
      } catch {
        /* sidecar cleanup is best-effort */
      }
    }
    log.warn(`database at ${path.basename(dbPath)} was unreadable (${(err as Error).message}); moved to ${path.basename(backup)} and starting with a fresh database`);
    clearMarker();
    return { raw: setup(), quarantined: backup };
  }
}

export class Db {
  readonly raw: DatabaseSync;
  readonly quarantinedBackup: string | null;
  private readonly markerPath: string;
  private flagged = false;
  private stmtCache = new Map<string, ReturnType<DatabaseSync['prepare']>>();

  constructor(dbPath: string) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    const opened = openDb(dbPath);
    this.raw = opened.raw;
    this.quarantinedBackup = opened.quarantined;
    this.markerPath = integrityMarkerPath(dbPath);
    log.debug('sqlite ready at', dbPath);
  }

  private stmt(sql: string) {
    let s = this.stmtCache.get(sql);
    if (!s) {
      s = this.raw.prepare(sql);
      this.stmtCache.set(sql, s);
    }
    return s;
  }

  private guard<T>(fn: () => T): T {
    try {
      return fn();
    } catch (err) {
      if (!this.flagged && isCorruptionError(err)) {
        this.flagged = true;
        try {
          fs.writeFileSync(this.markerPath, new Date().toISOString());
          log.warn(`database corruption detected (${(err as Error).message}); it will be checked and recovered on next start`);
        } catch {
          /* best-effort */
        }
      }
      throw err;
    }
  }

  get<T = Record<string, unknown>>(sql: string, ...params: unknown[]): T | undefined {
    return this.guard(() => this.stmt(sql).get(...(params as never[])) as T | undefined);
  }

  all<T = Record<string, unknown>>(sql: string, ...params: unknown[]): T[] {
    return this.guard(() => this.stmt(sql).all(...(params as never[])) as T[]);
  }

  run(sql: string, ...params: unknown[]): { changes: number; lastInsertRowid: number } {
    const res = this.guard(() => this.stmt(sql).run(...(params as never[])));
    return { changes: Number(res.changes ?? 0), lastInsertRowid: Number(res.lastInsertRowid ?? 0) };
  }

  /** Synchronous transaction helper (node:sqlite has no built-in one). */
  tx<T>(fn: () => T): T {
    this.guard(() => this.raw.exec('BEGIN IMMEDIATE'));
    try {
      const result = fn();
      this.guard(() => this.raw.exec('COMMIT'));
      return result;
    } catch (err) {
      try {
        this.raw.exec('ROLLBACK');
      } catch {
        /* ignore rollback failure */
      }
      throw err;
    }
  }

  close(): void {
    try {
      this.raw.close();
    } catch {
      /* ignore */
    }
  }
}
