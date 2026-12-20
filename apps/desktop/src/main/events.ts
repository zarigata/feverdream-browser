// Tiny typed event bus shared between main-process services.
export type AppEventMap = {
  'tab:created': { tabId: string; windowId: string };
  'tab:closed': { tabId: string; windowId: string };
  'tab:destroyed': { tabId: string };
  'tab:activated': { tabId: string; windowId: string; previousTabId: string | null };
  'tab:url': { tabId: string; url: string };
  'tab:title': { tabId: string; title: string };
  'tab:audio': { tabId: string; audible: boolean; muted: boolean };
  'window:created': { windowId: string };
  'window:closed': { windowId: string };
  'window:resized': { windowId: string };
  'window:layout': { windowId: string };
  'settings:changed': { settings: unknown; previous: unknown };
  'vault:unlocked': { vaultId: string };
  'vault:locked': Record<string, never>;
  'vault:changed': Record<string, never>;
  'sync:changed': Record<string, never>;
  'mods:changed': Record<string, never>;
  'media:changed': { tabId: string };
  'sidebar:active': { appId: string | null };
  'miniplayer:changed': { open: boolean; tabId: string | null; pinned: boolean };
  'permissions:decided': { origin: string; permission: string; decision: string };
};

type Handler = (payload: unknown) => void;

export class EventBus {
  private handlers = new Map<string, Set<Handler>>();

  on<K extends keyof AppEventMap>(event: K, handler: (payload: AppEventMap[K]) => void): () => void {
    return this.onAny(event as string, handler as Handler);
  }

  onAny(event: string, handler: Handler): () => void {
    let set = this.handlers.get(event);
    if (!set) {
      set = new Set();
      this.handlers.set(event, set);
    }
    set.add(handler);
    return () => set?.delete(handler);
  }

  emit<K extends keyof AppEventMap>(event: K, payload: AppEventMap[K]): void {
    const set = this.handlers.get(event as string);
    if (!set) return;
    for (const h of [...set]) {
      try {
        h(payload);
      } catch (err) {
        console.error(`[events] handler for ${String(event)} failed:`, err);
      }
    }
  }
}
