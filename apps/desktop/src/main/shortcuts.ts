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
    const row = this.db.get<{ count: number }>('SELECT COUNT(*) AS count FROM newtab_shortcuts');
    if ((row?.count ?? 0) > 0) return;
    this.db.tx(() => {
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
    return rows.map((r) => ({ id: r.id, title: r.title, url: r.url, icon: r.icon ?? null }));
  }

  add(input: { title: string; url: string; icon?: string | null }): NewTabShortcut {
    const id = randomUUID();
    const maxRow = this.db.get<{ next: number | null }>('SELECT MAX(sort_order) AS next FROM newtab_shortcuts');
    const order = (maxRow?.next ?? -1) + 1;
    this.db.run(
      'INSERT INTO newtab_shortcuts (id, title, url, icon, icon_url, sort_order) VALUES (?, ?, ?, ?, ?, ?)',
      id,
      input.title,
      input.url,
      input.icon ?? null,
      null,
      order,
    );
    return { id, title: input.title, url: input.url, icon: input.icon ?? null };
  }

  remove(id: string): void {
    this.db.run('DELETE FROM newtab_shortcuts WHERE id = ?', id);
  }
}
