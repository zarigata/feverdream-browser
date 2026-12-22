import { useState, type DragEvent } from 'react';
import { Plus, X, Pin, Volume2, VolumeX, Moon, Lock } from 'lucide-react';
import type { TabGroup, TabState } from '@shared/types';
import { Favicon, pageTitleFromUrl } from './Favicon';
import { cx, fd, playSound } from '../lib/fd';
import { GROUP_COLORS, nextGroupName } from '../lib/groups';

interface Props {
  tabs: TabState[];
  groups: TabGroup[];
  windowId: string;
  isPrivate: boolean;
  onNewTab: () => void;
}

export function TabStrip({ tabs, groups, windowId, isPrivate, onNewTab }: Props) {
  const [dragId, setDragId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [menuFor, setMenuFor] = useState<{ tab: TabState; x: number; y: number } | null>(null);

  const onDragStart = (e: DragEvent, tab: TabState) => {
    if (tab.isPinned) return;
    setDragId(tab.id);
    e.dataTransfer.effectAllowed = 'move';
    try {
      e.dataTransfer.setData('text/plain', tab.id);
    } catch {
      /* ignore */
    }
  };

  const onDrop = (e: DragEvent, target: TabState) => {
    e.preventDefault();
    const source = dragId || e.dataTransfer.getData('text/plain');
    setDragId(null);
    setDragOverId(null);
    if (!source || source === target.id) return;
    const targetTab = tabs.find((t) => t.id === target.id);
    if (targetTab?.isPinned) return;
    const unpinned = tabs.filter((t) => !t.isPinned);
    const ids = unpinned.map((t) => t.id);
    const from = ids.indexOf(source);
    const to = ids.indexOf(target.id);
    if (from < 0 || to < 0) return;
    ids.splice(from, 1);
    ids.splice(to, 0, source);
    const pinnedIds = tabs.filter((t) => t.isPinned).map((t) => t.id);
    void fd.tabs.reorder(windowId, [...pinnedIds, ...ids]).catch(() => undefined);
    playSound('toggle');
  };

  const activate = (tab: TabState) => {
    void fd.tabs.activate(tab.id, windowId);
  };

  const close = (e: React.MouseEvent, tab: TabState) => {
    e.stopPropagation();
    playSound('tab-close');
    void fd.tabs.close(tab.id, windowId);
  };

  const groupColor = (groupId: string | null): string | undefined => (groupId ? groups.find((g) => g.id === groupId)?.color : undefined);

  return (
    <div className="tabstrip drag-region">
      <div className="tabstrip-scroll no-drag">
        {tabs.map((tab) => {
          const color = groupColor(tab.groupId);
          return (
            <div
              key={tab.id}
              className={cx(
                'tab',
                tab.isActive && 'active',
                tab.isPinned && 'pinned',
                tab.isSleeping && 'sleeping',
                tab.isPrivate && 'private',
                dragOverId === tab.id && 'dragover',
              )}
              onClick={() => activate(tab)}
              onMouseDown={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  playSound('tab-close');
                  void fd.tabs.close(tab.id, windowId);
                }
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                const r = e.currentTarget.getBoundingClientRect();
                setMenuFor({ tab, x: e.clientX, y: Math.round(r.bottom + 4) });
              }}
              onDoubleClick={() => {
                void fd.tabs.setPinned(tab.id, !tab.isPinned);
                playSound('toggle');
              }}
              draggable={!tab.isPinned}
              onDragStart={(e) => onDragStart(e, tab)}
              onDragOver={(e) => {
                if (!dragId) return;
                e.preventDefault();
                setDragOverId(tab.id);
              }}
              onDragLeave={() => setDragOverId((id) => (id === tab.id ? null : id))}
              onDrop={(e) => onDrop(e, tab)}
              title={tab.title || pageTitleFromUrl(tab.url)}
              role="tab"
              aria-selected={tab.isActive}
              aria-label={tab.title || pageTitleFromUrl(tab.url)}
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  activate(tab);
                }
              }}
            >
              {color && <span className="tab-group-dot" style={{ background: color }} />}
              {tab.isSleeping ? (
                <Moon size={16} strokeWidth={1.5} className="tab-favicon" />
              ) : (
                <span className="tab-favicon">
                  <Favicon url={tab.url} given={tab.favicon} size={16} />
                </span>
              )}
              {!tab.isPinned && <span className="tab-title">{tab.title || pageTitleFromUrl(tab.url)}</span>}
              {tab.isAudible && !tab.isMuted && <Volume2 size={16} strokeWidth={1.5} className="tab-audio" />}
              {tab.isMuted && <VolumeX size={16} strokeWidth={1.5} className="tab-audio" />}
              {tab.isPrivate && !tab.isPinned && <Lock size={16} strokeWidth={1.5} className="tab-audio" style={{ color: 'var(--fd-accent-ink)' }} />}
              {!tab.isPinned && (
                <button className="tab-close" onClick={(e) => close(e, tab)} aria-label="Close tab" title="Close tab">
                  <X size={16} strokeWidth={1.5} />
                </button>
              )}
            </div>
          );
        })}
        <button className="icon-btn tabstrip-newtab" onClick={onNewTab} title="New tab (⌘T)" aria-label="New tab">
          <Plus size={16} strokeWidth={1.5} />
        </button>
      </div>
      {menuFor && (
        <TabMenu tab={menuFor.tab} at={menuFor} tabs={tabs} groups={groups} windowId={windowId} isPrivate={isPrivate} onClose={() => setMenuFor(null)} />
      )}
    </div>
  );
}

function TabMenu({ tab, at, tabs, groups, windowId, isPrivate, onClose }: { tab: TabState; at: { x: number; y: number }; tabs: TabState[]; groups: TabGroup[]; windowId: string; isPrivate: boolean; onClose: () => void }) {
  const item = (label: string, action: () => void, icon?: React.ReactNode) => (
    <button
      className="suggestion"
      key={label}
      onClick={() => {
        onClose();
        action();
      }}
    >
      <span className="suggestion-icon">{icon}</span>
      <span className="suggestion-text">{label}</span>
    </button>
  );
  const index = tabs.findIndex((t) => t.id === tab.id);
  return (
    <>
      <div className="tab-menu-backdrop" onClick={onClose} />
      <div className="tab-menu" style={{ left: Math.max(8, Math.min(at.x, window.innerWidth - 288)), top: at.y, maxHeight: `min(480px, calc(var(--fd-win-h, 100000px) - ${at.y + 8}px))` }}>
        {item(tab.isPinned ? 'Unpin tab' : 'Pin tab', () => void fd.tabs.setPinned(tab.id, !tab.isPinned), <Pin size={16} strokeWidth={1.5} />)}
        {item(tab.isMuted ? 'Unmute tab' : 'Mute tab', () => void fd.tabs.setMuted(tab.id, !tab.isMuted), tab.isMuted ? <Volume2 size={16} strokeWidth={1.5} /> : <VolumeX size={16} strokeWidth={1.5} />)}
        {!tab.isSleeping && item('Put tab to sleep', () => void fd.tabs.sleep(tab.id), <Moon size={16} strokeWidth={1.5} />)}
        {item('Duplicate tab', () => void fd.tabs.duplicate(tab.id), <Plus size={16} strokeWidth={1.5} />)}
        <div className="divider" />
        {item('Close other tabs', () => void fd.tabs.closeOthers(tab.id), <X size={16} strokeWidth={1.5} />)}
        {index < tabs.length - 1 && item('Close tabs to the right', () => void fd.tabs.closeToRight(tab.id), <X size={16} strokeWidth={1.5} />)}
        {item('Close tab', () => void fd.tabs.close(tab.id, windowId), <X size={16} strokeWidth={1.5} />)}
        {groups.length > 0 && (
          <>
            <div className="divider" />
            <button
              className="suggestion"
              onClick={() => {
                onClose();
                const tabIds = tabs.filter((t) => !t.isPinned).map((t) => t.id);
                void fd.groups.create(windowId, nextGroupName(groups), GROUP_COLORS[groups.length % GROUP_COLORS.length], tabIds);
              }}
            >
              <span className="suggestion-icon">
                <span className="tab-group-dot" style={{ background: 'var(--fd-accent)' }} />
              </span>
              <span className="suggestion-text">Group all tabs</span>
            </button>
          </>
        )}
        {tab.groupId && item('Remove from group', () => void fd.groups.assign(tab.id, null))}
        {groups.length > 0 &&
          groups
            .filter((g) => g.id !== tab.groupId)
            .map((g) => item(`Move to “${g.name}”`, () => void fd.groups.assign(tab.id, g.id), <span className="tab-group-dot" style={{ background: g.color }} />))}
        {item('New private window', () => void fd.window.create({ private: true }), <Lock size={16} strokeWidth={1.5} />)}
      </div>
    </>
  );
}
