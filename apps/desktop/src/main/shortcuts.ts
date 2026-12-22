// New-tab speed dial shortcuts repository.
import { randomUUID } from 'node:crypto';
import type { AppContext, ShortcutsRepoContract } from './contracts';
import type { NewTabShortcut } from '../shared/types';
import { DEFAULT_NEW_TAB_SHORTCUTS } from '../shared/defaults';

interface ShortcutRow {
  id: string;
  title: string;
  url: string;
  icon: string | null;
  sort_order: number;
}

export class ShortcutsRepo implements ShortcutsRepoContract {
  private readonly ctx: AppContext;

  constructor(ctx: AppContext) {
    this.ctx = ctx;
    this.seedDefaults();
  }

  private get db() {
    return this.ctx.db;
  }

  private seedDefaults(): void {
    // Seed once ever, not on "table empty": a user who deleted every tile
    // must keep an empty dial across restarts. Legacy profiles seeded by
    // the count-based version have rows but no flag — adopt them instead
    // of re-seeding into a UNIQUE constraint failure.
    if (this.db.get<{ value: string }>("SELECT value FROM meta WHERE key = 'shortcuts_seeded'")?.value) return;
    const seeded = this.db.get<{ count: number }>('SELECT COUNT(*) AS count FROM newtab_shortcuts')?.count ?? 0;
    if (seeded > 0) {
      this.db.run("INSERT OR REPLACE INTO meta (key, value) VALUES ('shortcuts_seeded', '1')");
      return;
    }
    this.db.tx(() => {
      this.db.run("INSERT OR REPLACE INTO meta (key, value) VALUES ('shortcuts_seeded', '1')");
      DEFAULT_NEW_TAB_SHORTCUTS.forEach((s, index) => {
        this.db.run(
          'INSERT INTO newtab_shortcuts (id, title, url, icon, icon_url, sort_order) VALUES (?, ?, ?, ?, ?, ?)',
          randomUUID(),
          s.title,
          s.url,
          s.icon ?? null,
          null,
          index,
        );
      });
    });
  }

  list(): NewTabShortcut[] {
    const rows = this.db.all<ShortcutRow>(
      'SELECT id, title, url, icon, sort_order FROM newtab_shortcuts ORDER BY sort_order ASC',
    );
    // Damaged rows would render as tiles and a click would send them to the search engine.
    return rows
      .filter((r) => typeof r.url === 'string' && /^https?:\/\/\S/i.test(r.url.trim()))
      .map((r) => ({ id: r.id, title: r.title, url: r.url, icon: r.icon ?? null }));
  }

  add(input: { title: string; url: string; icon?: string | null }): NewTabShortcut {
    if (!/^https?:\/\//i.test((input.url ?? '').trim())) throw new Error('Shortcut URL must use http(s)');
    // Canonical key so case/port variants (HTTPS://EXAMPLE.COM/ vs
    // https://example.com:443/) resolve to one tile, not duplicates.
    let key: string;
    try {
      const u = new URL(input.url.trim());
      key = `${u.protocol}//${u.host}${u.pathname}${u.search}${u.hash}`;
    } catch {
      throw new Error('Shortcut URL must use http(s)');
    }
    // Rows written before canonical keys existed store the raw URL form;
    // match by re-canonicalizing stored rows too (adds are rare, so a scan
    // is fine) and rewrite the stored URL to the canonical key.
    const storedRows = this.db.all<ShortcutRow>('SELECT id, title, url, icon, sort_order FROM newtab_shortcuts');
    const existing = storedRows.find((r) => {
      try {
        const u = new URL(r.url.trim());
        return `${u.protocol}//${u.host}${u.pathname}${u.search}${u.hash}` === key;
      } catch {
        return r.url.trim() === input.url.trim();
      }
    });
    if (existing) {
      this.db.run('UPDATE newtab_shortcuts SET title = ?, icon = ?, url = ? WHERE id = ?', input.title, input.icon ?? existing.icon ?? null, key, existing.id);
      return { id: existing.id, title: input.title, url: key, icon: input.icon ?? existing.icon ?? null };
    }
    const id = randomUUID();
    const maxRow = this.db.get<{ next: number | null }>('SELECT MAX(sort_order) AS next FROM newtab_shortcuts');
    const order = (maxRow?.next ?? -1) + 1;
    this.db.run(
      'INSERT INTO newtab_shortcuts (id, title, url, icon, icon_url, sort_order) VALUES (?, ?, ?, ?, ?, ?)',
      id,
      input.title,
      key,
      input.icon ?? null,
      null,
      order,
    );
    return { id, title: input.title, url: key, icon: input.icon ?? null };
  }

  remove(id: string): void {
    this.db.run('DELETE FROM newtab_shortcuts WHERE id = ?', id);
  }
}
