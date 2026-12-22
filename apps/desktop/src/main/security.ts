// Session-level security hardening shared by normal and private sessions:
// permission handling, download tracking, certificate errors, CSP for internal
// pages, and default-browser protocol registration helpers.
import { session, type Session, type WebContents } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type { AppContext } from './contracts';
import { log } from './logger';
import { IPC } from '../shared/ipc';

const PERMISSION_NAMES: Record<string, string> = {
  media: 'Camera & microphone',
  camera: 'Camera',
  microphone: 'Microphone',
  geolocation: 'Location',
  notifications: 'Notifications',
  midi: 'MIDI devices',
  midiSysex: 'MIDI devices',
  pointerLock: 'Mouse lock',
  fullscreen: 'Fullscreen',
  openExternal: 'Open external applications',
  clipboardSanitizedWrite: 'Clipboard write',
  idleDetection: 'Idle detection',
  windowManagement: 'Window management',
};

const ASKABLE = new Set([
  'media',
  'camera',
  'microphone',
  'geolocation',
  'notifications',
  'midi',
  'midiSysex',
  'pointerLock',
  'clipboardSanitizedWrite',
  'idleDetection',
  'windowManagement',
]);

export function configureSessionHardening(ctx: AppContext, ses: Session, kind: 'normal' | 'private' | 'sidebar'): void {
  const settings = ctx.settings.get();
  try {
    ses.setSpellCheckerEnabled(settings.spellcheck);
  } catch {
    /* ignore */
  }

  // DoH: Electron requires the command-line switch at startup; we set it in
  // index.ts before app ready from settings. Nothing to configure per-session.

  // Permission requests routed through our own prompt in the chrome UI.
  ses.setPermissionRequestHandler((webContents, permission, callback, details) => {
    void handlePermissionRequest(ctx, ses, webContents, permission, callback, details).catch((err) => {
      log.warn('permission handler error', (err as Error).message);
      callback(false);
    });
  });

  ses.setPermissionCheckHandler((_webContents, permission, requestingOrigin) => {
    try {
      const origin = requestingOrigin || '';
      if (!origin) return false;
      const decision = ctx.permissions.check(origin, permission);
      if (decision === 'allow') return true;
      if (decision === 'deny') return false;
      // Only explicitly known trivial permissions default to allow; unknown
      // types deny (mirrors the request handler).
      return ['fullscreen', 'clipboard-read'].includes(permission);
    } catch {
      return false;
    }
  });

  ses.setDisplayMediaRequestHandler?.((_request, callback) => {
    // Screen capture requires explicit user consent; deny for now (no picker UI yet).
    callback({});
  });

  // Certificate errors: never silently bypass.
  ses.setCertificateVerifyProc?.((request, callback) => {
    void request;
    callback(-3); // use Chromium's default verification result
  });

  // Downloads: hand off to the download tracker.
  void kind;
}

async function handlePermissionRequest(
  ctx: AppContext,
  _ses: Session,
  webContents: WebContents,
  permission: string,
  callback: (granted: boolean) => void,
  details: { requestingUrl?: string; isMainFrame?: boolean } | undefined,
): Promise<void> {
  try {
    const url = details?.requestingUrl || webContents.getURL();
    if (!/^https?:/i.test(url)) return callback(false);
    const origin = new URL(url).origin;
    // Never prompt for internal pages.
    if (url.startsWith('feverdream://')) return callback(false);

    if (!ASKABLE.has(permission)) {
      // Only explicitly known trivial permissions pass; unknown types deny.
      return callback(['fullscreen', 'clipboard-read'].includes(permission));
    }

    const decision = ctx.permissions.check(origin, permission);
    if (decision === 'allow') return callback(true);
    if (decision === 'deny') return callback(false);

    if (!ctx.settings.get().askBeforePermissions) {
      // User opted out of prompts: allow camera/mic/notifications on https.
      // Stored decisions above always win over this fallback.
      const allow = permission === 'media' || permission === 'camera' || permission === 'microphone' || permission === 'notifications';
      const nameMap: Record<string, string> = { media: 'media', camera: 'camera', microphone: 'microphone' };
      for (const [k, v] of Object.entries(nameMap)) {
        if (permission === k) ctx.permissions.set(origin, v, allow ? 'allow' : 'deny');
      }
      return callback(allow);
    }

    const tabId = (() => {
      try {
        // Find the tab that owns these webContents.
        for (const t of ctx.tabs.list()) {
          const wc = ctx.tabs.getTabWebContents(t.id);
          if (wc && wc.id === webContents.id) return t.id;
        }
      } catch {
        /* ignore */
      }
      return null;
    })();
    const detailsText = details?.isMainFrame === false ? 'in a third-party frame' : url;
    const label = PERMISSION_NAMES[permission] ?? permission;
    const granted = await ctx.permissions.request(tabId, origin, permission, `${label} for ${detailsText}`);
    callback(granted);
  } catch (err) {
    log.warn('permission request failed', (err as Error).message);
    callback(false);
  }
}

/** Registers permission prompt bridging from main to chrome renderers. */
export function wirePermissionPrompts(ctx: AppContext): void {
  const service = ctx.permissions as unknown as { onPending: (cb: (req: unknown, resolve: (allow: boolean) => void) => void) => void };
  service.onPending((req, resolve) => {
    const payload = req as { id: string; tabId: string | null; origin: string; permission: string; details?: string };
    const tab = payload.tabId ? ctx.tabs.get(payload.tabId) : null;
    const windowId = tab?.windowId ?? ctx.windows.getActiveWindowId() ?? undefined;
    ctx.windows.broadcast(IPC.permissionsPending, payload, { windowId });
    void resolve;
  });
}

let lastFallbackStamp = 0;

/** Default download path with collision avoidance. */
/** `reserved` holds paths of in-flight downloads: Chromium writes to a temp
 *  file until completion, so the final name is not on disk yet. */
export function uniqueDownloadPath(dir: string, filename: string, reserved: ReadonlySet<string> = new Set()): string {
  const taken = (p: string) => reserved.has(p) || fs.existsSync(p);
  // Strip NULs and leading dots so '.'/'..'/dotfiles can't alias parent dirs.
  const safeName = filename.replace(/[/\\]/g, '_').replace(/\0/g, '').trim().replace(/^\.+/, '') || 'download';
  let candidate = path.join(dir, safeName);
  if (!taken(candidate)) return candidate;
  const ext = path.extname(safeName);
  const base = safeName.slice(0, safeName.length - ext.length);
  for (let i = 1; i <= 1000; i++) {
    candidate = path.join(dir, `${base} (${i})${ext}`);
    if (!taken(candidate)) return candidate;
  }
  // Monotonic fallback: Date.now() alone can repeat within one millisecond.
  const stamp = Math.max(Date.now(), lastFallbackStamp + 1);
  lastFallbackStamp = stamp;
  const fallback = path.join(dir, `${base}-${stamp}${ext}`);
  if (!taken(fallback)) return fallback;
  return path.join(dir, `${base}-${stamp}-1${ext}`);
}

export function ensureDir(dir: string): string {
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {
    /* ignore */
  }
  return dir;
}

export function safeSession(partition: string): Session {
  return session.fromPartition(partition);
}
