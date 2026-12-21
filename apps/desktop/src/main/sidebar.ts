// Sidebar apps service: DB-backed list + active app tracking with callbacks.
import type { AppContext, SidebarServiceContract } from './contracts';
import type { SidebarApp } from '../shared/types';
import { DEFAULT_SIDEBAR_APPS } from '../shared/defaults';

interface SidebarRow {
  id: string;
  name: string;
  url: string;
  icon: string | null;
  partition: string;
  enabled: number;
  sort_order: number;
  notifications: number;
  pinned: number;
}

function rowToApp(row: SidebarRow): SidebarApp {
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    icon: row.icon ?? null,
    partition: row.partition,
    enabled: !!row.enabled,
    order: row.sort_order,
    notifications: !!row.notifications,
    pinned: !!row.pinned,
  };
}

function slugify(name: string): string {
  const base = (typeof name === 'string' ? name : '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base || 'app';
}

/** Sidebar web apps may only point at http(s) URLs; returns the trimmed URL. */
export function cleanSidebarUrl(url: unknown): string {
  if (typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!/^https?:\/\//i.test(trimmed)) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return `${parsed.protocol}//${parsed.host}${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return '';
  }
}

export interface SidebarServiceOptions {
  onOpen?: (appId: string, windowId?: string) => void;
  onClose?: (appId: string) => void;
  onChanged?: (apps: SidebarApp[]) => void;
}

export class SidebarService implements SidebarServiceContract {
  private readonly ctx: AppContext;
  private readonly opts: SidebarServiceOptions;
  private activeId: string | null = null;
  private activeWindowId: string | null = null;

  constructor(ctx: AppContext, opts: SidebarServiceOptions = {}) {
    this.ctx = ctx;
    this.opts = opts;
    this.seedDefaults();
  }

  private get db() {
    return this.ctx.db;
  }

  private seedDefaults(): void {
    // Seed once ever, not on "table empty": deleting all sidebar apps
    // must survive a restart (same fix as shortcuts). Legacy profiles
    // seeded by the count-based version have rows but no flag — adopt
    // them (set flag, skip insert) instead of re-seeding into a UNIQUE
    // constraint failure.
    if (this.db.get<{ value: string }>("SELECT value FROM meta WHERE key = 'sidebar_seeded'")?.value) return;
    const seeded = this.db.get<{ count: number }>('SELECT COUNT(*) AS count FROM sidebar_apps')?.count ?? 0;
    if (seeded > 0) {
      this.db.run("INSERT OR REPLACE INTO meta (key, value) VALUES ('sidebar_seeded', '1')");
      return;
    }
    this.db.tx(() => {
      this.db.run("INSERT OR REPLACE INTO meta (key, value) VALUES ('sidebar_seeded', '1')");
      DEFAULT_SIDEBAR_APPS.forEach((app, index) => {
        this.db.run(
          `INSERT INTO sidebar_apps (id, name, url, icon, partition, enabled, sort_order, notifications, pinned)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          app.id,
          app.name,
          app.url,
          app.icon ?? null,
          app.partition,
          app.enabled ? 1 : 0,
          typeof app.order === 'number' ? app.order : index,
          app.notifications ? 1 : 0,
          app.pinned ? 1 : 0,
        );
      });
    });
  }

  private notifyChanged(): void {
    try {
      this.opts.onChanged?.(this.list());
    } catch (err) {
      console.error('[sidebar] onChanged failed', err);
    }
  }

  private emitActive(): void {
    this.ctx.bus.emit('sidebar:active', { appId: this.activeId });
  }

  list(): SidebarApp[] {
    const rows = this.db.all<SidebarRow>(
      `SELECT id, name, url, icon, partition, enabled, sort_order, notifications, pinned
       FROM sidebar_apps ORDER BY sort_order ASC, rowid ASC`,
    );
    return rows.map(rowToApp);
  }

  private getById(id: string): SidebarApp | null {
    const row = this.db.get<SidebarRow>(
      `SELECT id, name, url, icon, partition, enabled, sort_order, notifications, pinned
       FROM sidebar_apps WHERE id = ?`,
      id,
    );
    return row ? rowToApp(row) : null;
  }

  add(input: { name: string; url: string; icon?: string; notifications?: boolean }): SidebarApp {
    const cleanUrl = cleanSidebarUrl(input?.url);
    if (!cleanUrl) throw new Error('Sidebar app URL must be an http(s) URL');
    const cleanName = typeof input?.name === 'string' && input.name.trim() ? input.name.trim() : cleanUrl;
    let baseId = slugify(cleanName);
    // Guarantee a unique slug id even when the same name is added twice.
    const existingIds = new Set(this.list().map((a) => a.id));
    let id = baseId;
    let n = 2;
    while (existingIds.has(id)) {
      id = `${baseId}-${n++}`;
    }
    baseId = id;
    const maxRow = this.db.get<{ next: number | null }>('SELECT MAX(sort_order) AS next FROM sidebar_apps');
    const order = (maxRow?.next ?? -1) + 1;
    const partition = `persist:sidebar:${baseId}`;
    const app: SidebarApp = {
      id: baseId,
      name: cleanName,
      url: cleanUrl,
      icon: typeof input?.icon === 'string' ? input.icon : null,
      partition,
      enabled: true,
      order,
      notifications: input.notifications ?? false,
      pinned: false,
    };
    this.db.run(
      `INSERT INTO sidebar_apps (id, name, url, icon, partition, enabled, sort_order, notifications, pinned)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      app.id,
      app.name,
      app.url,
      app.icon,
      app.partition,
      app.enabled ? 1 : 0,
      app.order,
      app.notifications ? 1 : 0,
      app.pinned ? 1 : 0,
    );
    this.notifyChanged();
    return app;
  }

  update(id: string, patch: Partial<SidebarApp>): SidebarApp | null {
    const current = this.getById(id);
    if (!current) return null;
    if (patch.url !== undefined && !cleanSidebarUrl(patch.url)) return null;
    const next: SidebarApp = {
      ...current,
      name: patch.name !== undefined && typeof patch.name === 'string' && patch.name.trim() ? patch.name.trim() : current.name,
      url: patch.url !== undefined ? cleanSidebarUrl(patch.url) : current.url,
      icon: patch.icon !== undefined ? (typeof patch.icon === 'string' ? patch.icon : null) : current.icon,
      enabled: patch.enabled !== undefined ? !!patch.enabled : current.enabled,
      order: patch.order !== undefined && Number.isFinite(patch.order) ? Math.max(0, Math.floor(patch.order)) : current.order,
      notifications: patch.notifications !== undefined ? !!patch.notifications : current.notifications,
      pinned: patch.pinned !== undefined ? !!patch.pinned : current.pinned,
      badge: patch.badge !== undefined ? patch.badge : current.badge,
    };
    this.db.run(
      `UPDATE sidebar_apps SET name = ?, url = ?, icon = ?, enabled = ?, sort_order = ?, notifications = ?, pinned = ?
       WHERE id = ?`,
      next.name,
      next.url,
      next.icon ?? null,
      next.enabled ? 1 : 0,
      next.order,
      next.notifications ? 1 : 0,
      next.pinned ? 1 : 0,
      id,
    );
    this.notifyChanged();
    return next;
  }

  async remove(id: string): Promise<void> {
    const wasActive = this.activeId === id;
    this.db.run('DELETE FROM sidebar_apps WHERE id = ?', id);
    if (wasActive) {
      this.activeId = null;
      this.activeWindowId = null;
      this.emitActive();
      try {
        this.opts.onClose?.(id);
      } catch (err) {
        console.error('[sidebar] onClose failed', err);
      }
    }
    this.notifyChanged();
  }

  reorder(ids: string[]): void {
    // Only a full permutation of existing ids may renumber: a partial or
    // foreign list would leave omitted rows on stale sort_order values and
    // silently reorder the list (same guard as bookmarks/tabs reorder).
    const existing = this.list().map((a) => a.id);
    if (ids.length !== existing.length || new Set(ids).size !== ids.length || !ids.every((id) => existing.includes(id))) return;
    this.db.tx(() => {
      ids.forEach((id, index) => {
        this.db.run('UPDATE sidebar_apps SET sort_order = ? WHERE id = ?', index, id);
      });
    });
    this.notifyChanged();
  }

  async open(id: string, windowId?: string): Promise<void> {
    const app = this.getById(id);
    if (!app) return;
    this.activeId = id;
    if (windowId) this.activeWindowId = windowId;
    this.emitActive();
    try {
      this.opts.onOpen?.(id, windowId);
    } catch (err) {
      console.error('[sidebar] onOpen failed', err);
    }
    this.notifyChanged();
  }

  async close(id: string): Promise<void> {
    const wasActive = this.activeId === id;
    if (wasActive) {
      this.activeId = null;
      this.activeWindowId = null;
      this.emitActive();
    }
    try {
      this.opts.onClose?.(id);
    } catch (err) {
      console.error('[sidebar] onClose failed', err);
    }
  }

  active(): string | null {
    return this.activeId;
  }

  setActive(appId: string | null, windowId?: string): void {
    this.activeId = appId;
    if (windowId) this.activeWindowId = windowId;
    if (appId === null) this.activeWindowId = null;
    this.emitActive();
  }

  onWindowClosed(windowId: string): void {
    const appId = this.activeId;
    if (!appId) return;
    if (this.activeWindowId && this.activeWindowId !== windowId) return;
    this.activeId = null;
    this.activeWindowId = null;
    this.emitActive();
    try {
      this.opts.onClose?.(appId);
    } catch (err) {
      console.error('[sidebar] onClose failed', err);
    }
  }
}