import { useState } from 'react';
import { ChevronDown, ChevronRight, Pencil, Trash2, Check, X } from 'lucide-react';
import type { TabGroup, TabState } from '@shared/types';
import { fd } from '../lib/fd';

const GROUP_COLORS = ['#ff5d8f', '#c2410c', '#39d98a', '#d9a441', '#4cc38a', '#ef5b60'];

export function GroupBar({ groups, tabs }: { groups: TabGroup[]; tabs: TabState[] }) {
  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState('');

  return (
    <div className="groupbar" role="toolbar" aria-label="Tab groups">
      {groups.map((g) => {
        const count = tabs.filter((t) => t.groupId === g.id).length;
        if (editing === g.id) {
          return (
            <div key={g.id} className="row" style={{ gap: 4 }}>
              <span className="tab-group-dot" style={{ background: g.color }} />
              <input
                className="input input-sm"
                autoFocus
                value={name}
                style={{ width: 130 }}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    void fd.groups.update(g.id, { name: name.trim() || g.name });
                    setEditing(null);
                  } else if (e.key === 'Escape') setEditing(null);
                }}
              />
              <button className="icon-btn" style={{ width: 24, height: 24 }} onClick={() => void fd.groups.update(g.id, { name: name.trim() || g.name }).then(() => setEditing(null))} title="Save" aria-label="Save group name">
                <Check size={16} strokeWidth={1.5} />
              </button>
              <button className="icon-btn" style={{ width: 24, height: 24 }} onClick={() => setEditing(null)} title="Cancel" aria-label="Cancel rename">
                <X size={16} strokeWidth={1.5} />
              </button>
            </div>
          );
        }
        return (
          <div key={g.id} className="group-chip">
            <button
              className="group-chip-main"
              onClick={() => void fd.groups.update(g.id, { collapsed: !g.collapsed })}
              title={g.collapsed ? 'Expand group' : 'Collapse group'}
            >
              <span className="tab-group-dot" style={{ background: g.color }} />
              {g.collapsed ? <ChevronRight size={16} strokeWidth={1.5} /> : <ChevronDown size={16} strokeWidth={1.5} />}
              <span style={{ fontWeight: 500 }}>{g.name}</span>
              <span className="faint mono">{count}</span>
            </button>
            <button
              className="icon-btn"
              style={{ width: 22, height: 22 }}
              title="Rename group"
              aria-label="Rename group"
              onClick={() => {
                setName(g.name);
                setEditing(g.id);
              }}
            >
              <Pencil size={16} strokeWidth={1.5} />
            </button>
            <button
              className="icon-btn"
              style={{ width: 22, height: 22 }}
              title="Change color"
              aria-label="Change group color"
              onClick={() => {
                const next = GROUP_COLORS[(GROUP_COLORS.indexOf(g.color) + 1) % GROUP_COLORS.length];
                void fd.groups.update(g.id, { color: next });
              }}
            >
              <span style={{ width: 10, height: 10, borderRadius: '50%', background: g.color, display: 'inline-block' }} />
            </button>
            <button className="icon-btn" style={{ width: 22, height: 22 }} title="Remove group" aria-label="Remove group" onClick={() => void fd.groups.remove(g.id)}>
              <Trash2 size={16} strokeWidth={1.5} />
            </button>
          </div>
        );
      })}
      <span className="faint" style={{ fontSize: 11, marginLeft: 4 }}>
        Click a group to collapse it. Assign tabs from the tab menu.
      </span>
    </div>
  );
}
