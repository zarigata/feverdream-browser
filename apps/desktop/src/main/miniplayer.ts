// Mini Player: a small always-on-top frameless window that temporarily hosts
// a tab's WebContentsView so video keeps playing over other apps.
// No top-level Electron import — everything Electron-related is loaded lazily
// so the service can be instantiated in plain Node tests.
import type { AppContext, MiniPlayerContract } from './contracts';

type Corner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

export interface MiniPlayerState {
  open: boolean;
  tabId: string | null;
  pinned: boolean;
}

export interface MiniPlayerOptions {
  onChanged?: (state: MiniPlayerState) => void;
  /** Called when the tab's view must be re-attached to its main window. */
  reattachView?: (tabId: string) => void;
  /** Called when the tab's view is about to be moved into the mini window. */
  detachView?: (tabId: string) => void;
}

const DEFAULT_WIDTH = 420;
const DEFAULT_HEIGHT = 236;
const MIN_WIDTH = 240;
const MIN_HEIGHT = 135;
const EDGE_MARGIN = 16;

interface MiniWindowLike {
  contentView: { addChildView: (v: unknown) => void; removeChildView: (v: unknown) => void };
  setBounds: (b: { x: number; y: number; width: number; height: number }) => void;
  getBounds: () => { x: number; y: number; width: number; height: number };
  getContentBounds: () => { x: number; y: number; width: number; height: number };
  setAlwaysOnTop: (flag: boolean, level?: string) => void;
  setVisibleOnAllWorkspaces?: (visible: boolean, opts?: { visibleOnFullScreen?: boolean }) => void;
  show: () => void;
  focus?: () => void;
  destroy: () => void;
  isDestroyed: () => boolean;
  on: (event: string, listener: (...args: unknown[]) => void) => void;
  setTitle?: (title: string) => void;
}

interface ViewLike {
  setBounds: (b: { x: number; y: number; width: number; height: number }) => void;
  setVisible?: (visible: boolean) => void;
}

interface DisplayLike {
  workArea: { x: number; y: number; width: number; height: number };
}

export class MiniPlayerService implements MiniPlayerContract {
  private readonly ctx: AppContext;
  private readonly opts: MiniPlayerOptions;

  private _open = false;
  private _tabId: string | null = null;
  private _pinned = true;
  private _originWindowId: string | null = null;
  private _win: MiniWindowLike | null = null;
  private _view: ViewLike | null = null;
  private _closing = false;
  private _resizeHandler: (() => void) | null = null;

  constructor(ctx: AppContext, opts: MiniPlayerOptions = {}) {
    this.ctx = ctx;
    this.opts = opts;
  }

  init(): void {
    /* no background work needed */
  }

  /* ------------------------------------------------------------------ */
  /* State                                                               */
  /* ------------------------------------------------------------------ */

  isOpen(): boolean {
    return this._open && !!this._win;
  }

  activeTabId(): string | null {
    return this._tabId;
  }

  state(): MiniPlayerState {
    return { open: this.isOpen(), tabId: this._tabId, pinned: this._pinned };
  }

  /** True while the given tab's view is hosted in the mini player window. */
  isTabInMiniPlayer(tabId: string): boolean {
    return this.isOpen() && this._tabId === tabId;
  }

  private emitChanged(): void {
    const state = this.state();
    try {
      this.opts.onChanged?.(state);
    } catch {
      /* ignore */
    }
    try {
      this.ctx.bus?.emit?.('miniplayer:changed', { open: state.open, tabId: state.tabId, pinned: state.pinned });
    } catch {
      /* ignore */
    }
  }

  /* ------------------------------------------------------------------ */
  /* Geometry helpers                                                    */
  /* ------------------------------------------------------------------ */

  private clampToWorkArea(
    bounds: { x: number; y: number; width: number; height: number },
    workArea: { x: number; y: number; width: number; height: number },
  ): { x: number; y: number; width: number; height: number } {
    const width = Math.max(MIN_WIDTH, Math.min(Math.round(bounds.width), workArea.width));
    const height = Math.max(MIN_HEIGHT, Math.min(Math.round(bounds.height), workArea.height));
    const maxX = workArea.x + workArea.width - width;
    const maxY = workArea.y + workArea.height - height;
    const x = Math.max(workArea.x, Math.min(Math.round(bounds.x), maxX));
    const y = Math.max(workArea.y, Math.min(Math.round(bounds.y), maxY));
    return { x, y, width, height };
  }

  private syncViewBounds(): void {
    if (!this._win || !this._view) return;
    try {
      const cb = this._win.getContentBounds();
      this._view.setBounds({ x: 0, y: 0, width: Math.max(1, cb.width), height: Math.max(1, cb.height) });
    } catch {
      /* ignore */
    }
  }

  /* ------------------------------------------------------------------ */
  /* Open / close                                                        */
  /* ------------------------------------------------------------------ */

  async open(tabId: string): Promise<void> {
    if (!tabId) throw new Error('tabId is required');
    if (this.isOpen() && this._tabId === tabId) return;
    if (this.isOpen()) await this.close();

    const view = this.ctx.tabs.getTabWebContentsView(tabId);
    if (!view) throw new Error(`Tab ${tabId} has no WebContentsView`);
    const tab = this.ctx.tabs.get(tabId);

    let electron: {
      BaseWindow?: new (options: Record<string, unknown>) => MiniWindowLike;
      screen?: { getPrimaryDisplay: () => DisplayLike; getDisplayMatching?: (b: unknown) => DisplayLike };
    };
    try {
      electron = (await import('electron')) as unknown as typeof electron;
    } catch (err) {
      throw new Error(`Electron is unavailable: ${(err as Error).message}`);
    }
    if (!electron.BaseWindow) throw new Error('Electron BaseWindow is unavailable');

    let display: DisplayLike | null = null;
    try {
      display = electron.screen?.getPrimaryDisplay?.() ?? null;
    } catch {
      display = null;
    }
    const workArea = display?.workArea ?? { x: 0, y: 0, width: 1280, height: 800 };
    const width = Math.min(DEFAULT_WIDTH, workArea.width);
    const height = Math.min(DEFAULT_HEIGHT, workArea.height);
    const initialBounds = this.clampToWorkArea(
      {
        x: workArea.x + workArea.width - width - EDGE_MARGIN,
        y: workArea.y + workArea.height - height - EDGE_MARGIN,
        width,
        height,
      },
      workArea,
    );

    let win: MiniWindowLike;
    try {
      win = new electron.BaseWindow({
        width: initialBounds.width,
        height: initialBounds.height,
        x: initialBounds.x,
        y: initialBounds.y,
        minWidth: MIN_WIDTH,
        minHeight: MIN_HEIGHT,
        title: 'FeverDream Mini Player',
        backgroundColor: '#0f1117',
        frame: false,
        resizable: true,
        alwaysOnTop: this._pinned,
        show: false,
        skipTaskbar: false,
        roundedCorners: true,
      });
    } catch (err) {
      throw new Error(`Failed to create mini player window: ${(err as Error).message}`);
    }

    // Detach the view from the main window (main owns layout) and move it in.
    try {
      if (this.opts.detachView) {
        this.opts.detachView(tabId);
      } else {
        const w = this.ctx.windows as unknown as { detachTabView?: (id: string) => void };
        w.detachTabView?.(tabId);
      }
    } catch {
      /* ignore */
    }

    try {
      try {
        view.setVisible(true);
      } catch {
        /* ignore */
      }
      win.contentView.addChildView(view);
    } catch (err) {
      // Putting it back is best-effort; rethrow so callers know opening failed.
      this.reattach(tabId);
      try {
        win.destroy();
      } catch {
        /* ignore */
      }
      throw new Error(`Failed to attach tab view to mini player: ${(err as Error).message}`);
    }

    this._win = win;
    this._view = view as unknown as ViewLike;
    this._tabId = tabId;
    this._originWindowId = tab?.windowId ?? null;
    this._open = true;

    this.syncViewBounds();

    this._resizeHandler = () => this.syncViewBounds();
    try {
      win.on('resize', this._resizeHandler);
      win.on('closed', () => {
        if (this._closing) return;
        // User/system closed the mini window directly.
        const closingTab = this._tabId;
        this._win = null;
        this._view = null;
        this._open = false;
        this._tabId = null;
        this._originWindowId = null;
        if (closingTab) this.reattach(closingTab);
        this.emitChanged();
      });
    } catch {
      /* ignore listener wiring failure */
    }

    try {
      win.show();
      if (this._pinned) this.applyPin(win, true);
    } catch {
      /* ignore */
    }

    this.emitChanged();
  }

  private reattach(tabId: string): void {
    try {
      if (this.opts.reattachView) {
        this.opts.reattachView(tabId);
        return;
      }
      const w = this.ctx.windows as unknown as { reattachTabView?: (id: string) => void };
      w.reattachTabView?.(tabId);
    } catch {
      /* ignore */
    }
  }

  async close(): Promise<void> {
    if (!this._open && !this._win) return;
    const tabId = this._tabId;
    const win = this._win;
    this._closing = true;
    try {
      if (win && this._view) {
        try {
          win.contentView.removeChildView(this._view);
        } catch {
          /* ignore */
        }
      }
      if (this._resizeHandler && win) {
        try {
          // BaseWindow has no removeListener typing here; listener dies with window.
          void this._resizeHandler;
        } catch {
          /* ignore */
        }
      }
      if (win) {
        try {
          if (!win.isDestroyed()) win.destroy();
        } catch {
          /* ignore */
        }
      }
      if (tabId) this.reattach(tabId);
    } finally {
      this._win = null;
      this._view = null;
      this._open = false;
      this._tabId = null;
      this._originWindowId = null;
      this._resizeHandler = null;
      this._closing = false;
    }
    this.emitChanged();
  }

  private applyPin(win: MiniWindowLike, pinned: boolean): void {
    try {
      if (pinned) {
        win.setAlwaysOnTop(true, 'floating');
        win.setVisibleOnAllWorkspaces?.(true, { visibleOnFullScreen: true });
      } else {
        win.setAlwaysOnTop(false);
        win.setVisibleOnAllWorkspaces?.(false);
      }
    } catch {
      /* ignore platform quirks */
    }
  }

  /* ------------------------------------------------------------------ */
  /* Window controls                                                     */
  /* ------------------------------------------------------------------ */

  async setBounds(bounds: { x: number; y: number; width: number; height: number }): Promise<void> {
    const win = this._win;
    if (!win || win.isDestroyed()) return;
    const raw = (bounds ?? {}) as Record<string, unknown>;
    const [x, y, width, height] = ['x', 'y', 'width', 'height'].map((k) => raw[k]);
    if (![x, y, width, height].every((v) => typeof v === 'number' && Number.isFinite(v))) return;
    bounds = { x: x as number, y: y as number, width: width as number, height: height as number };
    let workArea = { x: 0, y: 0, width: 10000, height: 10000 };
    try {
      const electron = (await import('electron')) as unknown as {
        screen?: {
          getPrimaryDisplay?: () => DisplayLike;
          getDisplayMatching?: (b: { x: number; y: number; width: number; height: number }) => DisplayLike;
        };
      };
      const matching = electron.screen?.getDisplayMatching?.(bounds) ?? null;
      const display = matching ?? electron.screen?.getPrimaryDisplay?.() ?? null;
      if (display) workArea = display.workArea;
    } catch {
      /* use loose bounds */
    }
    const clamped = this.clampToWorkArea(bounds, workArea);
    try {
      win.setBounds(clamped);
    } catch {
      /* ignore */
    }
    this.syncViewBounds();
  }

  async pin(pinned: boolean): Promise<void> {
    this._pinned = Boolean(pinned);
    if (this._win && !this._win.isDestroyed()) this.applyPin(this._win, this._pinned);
    this.emitChanged();
  }

  async dockToCorner(corner: Corner): Promise<void> {
    const win = this._win;
    if (!win || win.isDestroyed()) return;
    let workArea = { x: 0, y: 0, width: 1280, height: 800 };
    try {
      const electron = (await import('electron')) as unknown as {
        screen?: { getPrimaryDisplay?: () => DisplayLike };
      };
      const display = electron.screen?.getPrimaryDisplay?.() ?? null;
      if (display) workArea = display.workArea;
    } catch {
      /* fallback */
    }
    let current: { width: number; height: number };
    try {
      const b = win.getBounds();
      current = { width: b.width, height: b.height };
    } catch {
      current = { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT };
    }
    const width = Math.max(MIN_WIDTH, Math.min(current.width, workArea.width));
    const height = Math.max(MIN_HEIGHT, Math.min(current.height, workArea.height));
    const left = workArea.x + EDGE_MARGIN;
    const right = workArea.x + workArea.width - width - EDGE_MARGIN;
    const top = workArea.y + EDGE_MARGIN;
    const bottom = workArea.y + workArea.height - height - EDGE_MARGIN;
    const x = corner.endsWith('left') ? left : right;
    const y = corner.startsWith('top') ? top : bottom;
    await this.setBounds({ x, y, width, height });
  }

  /* ------------------------------------------------------------------ */
  /* Lifecycle notifications                                             */
  /* ------------------------------------------------------------------ */

  onTabClosed(tabId: string): void {
    if (this._tabId !== tabId) return;
    // The tab is going away: drop the view without trying to reattach it.
    const win = this._win;
    const view = this._view;
    this._closing = true;
    try {
      if (win && view) {
        try {
          win.contentView.removeChildView(view);
        } catch {
          /* ignore */
        }
      }
      if (win) {
        try {
          if (!win.isDestroyed()) win.destroy();
        } catch {
          /* ignore */
        }
      }
    } finally {
      this._win = null;
      this._view = null;
      this._open = false;
      this._tabId = null;
      this._originWindowId = null;
      this._resizeHandler = null;
      this._closing = false;
    }
    this.emitChanged();
  }

  onWindowClosed(windowId: string): void {
    if (!this._open) return;
    if (!this._originWindowId || this._originWindowId === windowId) {
      // Origin window is gone; close the mini player without reattaching.
      const tabId = this._tabId;
      if (tabId) this.onTabClosed(tabId);
    }
  }

  getOriginWindowId(): string | null {
    return this._originWindowId;
  }
}

export type { Corner };
