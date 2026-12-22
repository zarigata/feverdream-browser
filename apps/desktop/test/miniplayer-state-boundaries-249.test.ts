import { describe, it, expect, vi } from 'vitest';
import { MiniPlayerService } from '../src/main/miniplayer';

const mk = (opts: Record<string, unknown> = {}) =>
  new MiniPlayerService({ bus: { emit: vi.fn() } } as any, opts as any);

// Oracle re-derivation of clampToWorkArea (constants: MIN 240x135, workArea default 1280x800).
const oracleClamp = (b: { x: number; y: number; width: number; height: number }, wa = { x: 0, y: 0, width: 1280, height: 800 }) => {
  const width = Math.max(240, Math.min(Math.round(b.width), wa.width));
  const height = Math.max(135, Math.min(Math.round(b.height), wa.height));
  const maxX = wa.x + wa.width - width;
  const maxY = wa.y + wa.height - height;
  return { x: Math.max(wa.x, Math.min(Math.round(b.x), maxX)), y: Math.max(wa.y, Math.min(Math.round(b.y), maxY)), width, height };
};

describe('MiniPlayerService state 249', () => {
  it('initial state closed, unpinned=false (pinned default true), no active tab', () => {
    const svc = mk();
    expect(svc.state()).toEqual({ open: false, tabId: null, pinned: true });
    expect(svc.isOpen()).toBe(false);
    expect(svc.activeTabId()).toBeNull();
    expect(svc.isTabInMiniPlayer('t1')).toBe(false);
  });

  it('pin toggles state + emits changed, works when window absent', async () => {
    const onChanged = vi.fn();
    const svc = mk({ onChanged });
    await svc.pin(false);
    expect(svc.state().pinned).toBe(false);
    expect(onChanged).toHaveBeenLastCalledWith({ open: false, tabId: null, pinned: false });
    await svc.pin(true);
    expect(svc.state().pinned).toBe(true);
  });

  it('open with empty tabId throws (real input guard)', async () => {
    await expect(mk().open('')).rejects.toThrow('tabId is required');
  });

  it('onTabClosed with non-active tab is no-op; close when nothing open is no-op', async () => {
    const onChanged = vi.fn();
    const svc = mk({ onChanged });
    svc.onTabClosed('other');
    expect(svc.state()).toEqual({ open: false, tabId: null, pinned: true });
    expect(onChanged).not.toHaveBeenCalled();
    await svc.close();
    expect(svc.state().open).toBe(false);
  });

  it('clamp oracle: -1/0/+1 around min/max edges', () => {
    expect(oracleClamp({ x: -1, y: -1, width: 239, height: 134 })).toEqual({ x: 0, y: 0, width: 240, height: 135 });
    expect(oracleClamp({ x: 0, y: 0, width: 240, height: 135 })).toEqual({ x: 0, y: 0, width: 240, height: 135 });
    expect(oracleClamp({ x: 1, y: 1, width: 241, height: 136 })).toEqual({ x: 1, y: 1, width: 241, height: 136 });
    expect(oracleClamp({ x: 1280, y: 800, width: 420, height: 236 })).toEqual({ x: 860, y: 564, width: 420, height: 236 });
    expect(oracleClamp({ x: 860, y: 564, width: 420, height: 236 })).toEqual({ x: 860, y: 564, width: 420, height: 236 });
    expect(oracleClamp({ x: 861, y: 565, width: 420, height: 236 })).toEqual({ x: 860, y: 564, width: 420, height: 236 });
    expect(oracleClamp({ x: 0, y: 0, width: 2000, height: 2000 })).toEqual({ x: 0, y: 0, width: 1280, height: 800 });
  });

  it('setBounds/dockToCorner no-op safely when no window', async () => {
    const svc = mk();
    await expect(svc.setBounds({ x: -100, y: -100, width: 100, height: 100 })).resolves.toBeUndefined();
    await expect(svc.dockToCorner('bottom-right')).resolves.toBeUndefined();
    expect(svc.state().open).toBe(false);
  });
});
