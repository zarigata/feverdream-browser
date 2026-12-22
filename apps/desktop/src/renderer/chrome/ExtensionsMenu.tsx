import { useEffect, useState } from 'react';
import { Blocks, Settings2 } from 'lucide-react';
import type { InstalledExtension } from '@shared/types';
import { fd } from '../lib/fd';

/** Toolbar button listing running extensions; clicking one opens its popup under the button. */
export function ExtensionsMenu({ onManage }: { onManage: () => void }) {
  const [list, setList] = useState<InstalledExtension[]>([]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    void fd.extensions.list().then(setList).catch(() => setList([]));
    return fd.extensions.onChanged(setList);
  }, []);

  const running = list.filter((e) => e.enabled && e.running);
  if (running.length === 0) return null;

  const launch = (ext: InstalledExtension, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    setOpen(false);
    void fd.extensions.openPopup(ext.id, { x: r.x, y: r.y, width: r.width, height: r.height });
  };

  return (
    <div className="popover-anchor">
      <button className="icon-btn" title="Extensions" aria-label="Extensions" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <Blocks size={16} strokeWidth={1.5} />
      </button>
      {open && (
        <div className="popover extensions-popover" role="menu" aria-label="Extensions" onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}>
          {running.map((ext) => (
            <button
              key={ext.id}
              className="suggestion"
              role="menuitem"
              disabled={!ext.hasPopup}
              title={ext.hasPopup ? ext.description || ext.name : `${ext.name} has no popup`}
              onClick={(e) => launch(ext, e.currentTarget.closest('.popover-anchor') as HTMLElement)}
            >
              <span className="suggestion-icon">{ext.icon ? <img src={ext.icon} alt="" width={16} height={16} /> : <Blocks size={16} strokeWidth={1.5} />}</span>
              <span className="suggestion-text">{ext.name}</span>
            </button>
          ))}
          <div className="divider" />
          <button
            className="suggestion"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onManage();
            }}
          >
            <span className="suggestion-icon">
              <Settings2 size={16} strokeWidth={1.5} />
            </span>
            <span className="suggestion-text">Manage extensions</span>
          </button>
        </div>
      )}
    </div>
  );
}
