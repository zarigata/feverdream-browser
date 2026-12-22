// Tab groups repository backed by the `tab_groups` table.
import { randomUUID } from 'node:crypto';
import type { AppContext, GroupsRepoContract } from './contracts';
import type { TabGroup } from '../shared/types';

interface GroupRow {
  id: string;
  name: string;
  color: string;
  collapsed: number;
}

const DEFAULT_NAME = 'Group';
const DEFAULT_COLOR = '#ff5d8f';
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

function cleanName(name: unknown): string {
  return (typeof name === 'string' ? name.trim().slice(0, 40) : '') || DEFAULT_NAME;
}

function cleanColor(color: unknown): string {
  const c = typeof color === 'string' ? color.trim() : '';
  return HEX_COLOR.test(c) ? c : DEFAULT_COLOR;
}

/** Rows written by older builds or damaged on disk get the same rules as create(). */
function rowToGroup(row: GroupRow): TabGroup {
  return { id: row.id, name: cleanName(row.name), color: cleanColor(row.color), collapsed: !!row.collapsed };
}

export interface GroupsRepoOptions {
  onChanged?: (groups: TabGroup[]) => void;
}

export class GroupsRepo implements GroupsRepoContract {
  private readonly ctx: AppContext;
  private readonly opts: GroupsRepoOptions;

  constructor(ctx: AppContext, opts: GroupsRepoOptions = {}) {
    this.ctx = ctx;
    this.opts = opts;
  }

  private get db() {
    return this.ctx.db;
  }

  private notify(): void {
    try {
      this.opts.onChanged?.(this.list());
    } catch (err) {
      console.error('[groups] onChanged failed', err);
    }
  }

  list(): TabGroup[] {
    const rows = this.db.all<GroupRow>('SELECT id, name, color, collapsed FROM tab_groups ORDER BY rowid ASC');
    return rows.map(rowToGroup);
  }

  create(name: string, color: string): TabGroup {
    const id = randomUUID();
    const group: TabGroup = { id, name: cleanName(name), color: cleanColor(color), collapsed: false };
    this.db.run(
      'INSERT INTO tab_groups (id, name, color, collapsed) VALUES (?, ?, ?, 0)',
      group.id,
      group.name,
      group.color,
    );
    this.notify();
    return group;
  }

  update(
    groupId: string,
    patch: Partial<Pick<TabGroup, 'name' | 'color' | 'collapsed'>>,
  ): TabGroup | null {
    const current = this.get(groupId);
    if (!current) return null;
    const nextName = typeof patch.name === 'string' && patch.name.trim() ? cleanName(patch.name) : current.name;
    const nextColor =
      typeof patch.color === 'string' && HEX_COLOR.test(patch.color.trim()) ? patch.color.trim() : current.color;
    const next: TabGroup = {
      ...current,
      name: nextName,
      color: nextColor,
      collapsed: patch.collapsed !== undefined ? !!patch.collapsed : current.collapsed,
    };
    this.db.run(
      'UPDATE tab_groups SET name = ?, color = ?, collapsed = ? WHERE id = ?',
      next.name,
      next.color,
      next.collapsed ? 1 : 0,
      groupId,
    );
    this.notify();
    return next;
  }

  remove(groupId: string): void {
    this.db.run('DELETE FROM tab_groups WHERE id = ?', groupId);
    this.notify();
  }

  get(groupId: string): TabGroup | null {
    const row = this.db.get<GroupRow>('SELECT id, name, color, collapsed FROM tab_groups WHERE id = ?', groupId);
    return row ? rowToGroup(row) : null;
  }
}
