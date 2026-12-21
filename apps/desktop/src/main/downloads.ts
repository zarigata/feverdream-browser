// Downloads repository backed by the `downloads` table.
import type { AppContext, DownloadsRepoContract } from './contracts';
import type { DownloadItem } from '../shared/types';

interface DownloadRow {
  id: string;
  url: string;
  filename: string;
  save_path: string;
  total_bytes: number;
  received_bytes: number;
  state: string;
  paused: number;
  start_time: number;
  end_time: number | null;
  mime_type: string;
  danger: number;
}

function rowToItem(row: DownloadRow): DownloadItem {
  const item: DownloadItem = {
    id: row.id,
    url: row.url,
    filename: row.filename,
    savePath: row.save_path,
    totalBytes: row.total_bytes ?? 0,
    receivedBytes: row.received_bytes ?? 0,
    state: row.state as DownloadItem['state'],
    paused: !!row.paused,
    startTime: row.start_time,
    mimeType: row.mime_type ?? '',
  };
  if (row.end_time !== null && row.end_time !== undefined) item.endTime = row.end_time;
  if (row.danger) item.danger = true;
  return item;
}

export interface DownloadsRepoOptions {
  onChanged?: () => void;
  onUpdated?: (item: DownloadItem) => void;
}

export class DownloadsRepo implements DownloadsRepoContract {
  private readonly ctx: AppContext;
  private readonly opts: DownloadsRepoOptions;

  constructor(ctx: AppContext, opts: DownloadsRepoOptions = {}) {
    this.ctx = ctx;
    this.opts = opts;
  }

  private get db() {
    return this.ctx.db;
  }

  private notifyChanged(): void {
    try {
      this.opts.onChanged?.();
    } catch (err) {
      console.error('[downloads] onChanged failed', err);
    }
  }

  private notifyUpdated(item: DownloadItem): void {
    try {
      this.opts.onUpdated?.(item);
    } catch (err) {
      console.error('[downloads] onUpdated failed', err);
    }
  }

  list(): DownloadItem[] {
    const rows = this.db.all<DownloadRow>(
      `SELECT id, url, filename, save_path, total_bytes, received_bytes, state, paused,
              start_time, end_time, mime_type, danger
       FROM downloads ORDER BY start_time DESC`,
    );
    return rows.map(rowToItem);
  }

  upsert(item: DownloadItem): void {
    // Terminal states absorb stale late events: a delayed `progressing`
    // callback arriving after `cancelled`/`completed` must not resurrect
    // the download. Allow terminal→terminal (e.g. restart reconcile).
    const existing = this.get(item.id);
    if (existing && (existing.state === 'completed' || existing.state === 'cancelled' || existing.state === 'interrupted')
        && (item.state === 'progressing' || item.state === 'paused')) {
      return;
    }
    this.db.run(
      `INSERT INTO downloads (id, url, filename, save_path, total_bytes, received_bytes, state, paused, start_time, end_time, mime_type, danger)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         url = excluded.url,
         filename = excluded.filename,
         save_path = excluded.save_path,
         total_bytes = excluded.total_bytes,
         received_bytes = excluded.received_bytes,
         state = excluded.state,
         paused = excluded.paused,
         start_time = excluded.start_time,
         end_time = excluded.end_time,
         mime_type = excluded.mime_type,
         danger = excluded.danger`,
      item.id,
      item.url,
      item.filename,
      item.savePath,
      item.totalBytes ?? 0,
      item.receivedBytes ?? 0,
      item.state,
      item.paused ? 1 : 0,
      item.startTime,
      item.endTime ?? null,
      item.mimeType ?? '',
      item.danger ? 1 : 0,
    );
    this.notifyChanged();
    this.notifyUpdated(item);
  }

  remove(id: string): void {
    this.db.run('DELETE FROM downloads WHERE id = ?', id);
    this.notifyChanged();
  }

  clear(keepActive = true): void {
    if (keepActive) {
      // "Clear completed" in the UI (panel + page) promises to remove finished
      // rows only; in-flight/paused downloads stay listed and controllable.
      this.db.run("DELETE FROM downloads WHERE state NOT IN ('progressing', 'paused')");
    } else {
      // Explicit "clear all downloads" (Clear browsing data → Download history).
      this.db.run('DELETE FROM downloads');
    }
    this.notifyChanged();
  }

  get(id: string): DownloadItem | null {
    const row = this.db.get<DownloadRow>(
      `SELECT id, url, filename, save_path, total_bytes, received_bytes, state, paused,
              start_time, end_time, mime_type, danger
       FROM downloads WHERE id = ?`,
      id,
    );
    return row ? rowToItem(row) : null;
  }
}
