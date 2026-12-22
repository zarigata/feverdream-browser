// Toolbar popups for Chrome extensions: a frameless child window anchored
// under the toolbar button, sized to the popup document, closed on blur.
import { BrowserWindow, screen, type BaseWindow, type Session } from 'electron';

export interface Anchor { x: number; y: number; width: number; height: number }

const MIN = { w: 25, h: 25 };
const MAX = { w: 800, h: 600 };

let current: BrowserWindow | null = null;

/** Clamps a popup rect into the work area; right edge aligns with the anchor's right edge. */
export function placePopup(anchor: Anchor, size: { w: number; h: number }, origin: { x: number; y: number }, work: { x: number; y: number; width: number; height: number }) {
  const w = Math.min(Math.max(Math.round(size.w), MIN.w), MAX.w, work.width);
  const h = Math.min(Math.max(Math.round(size.h), MIN.h), MAX.h, work.height);
  let x = Math.round(origin.x + anchor.x + anchor.width - w);
  let y = Math.round(origin.y + anchor.y + anchor.height + 4);
  x = Math.min(Math.max(x, work.x), work.x + work.width - w);
  if (y + h > work.y + work.height) y = Math.round(origin.y + anchor.y - h - 4);
  // The anchor itself may be off screen (window dragged past the work area).
  y = Math.min(Math.max(y, work.y), work.y + work.height - h);
  return { x, y, width: w, height: h };
}

/** `viewOffset` is the anchor's view position inside the window content (the chrome view sits right of the rail). */
export async function openExtensionPopup(parent: BaseWindow, ses: Session, url: string, anchor: Anchor, viewOffset = { x: 0, y: 0 }): Promise<boolean> {
  if (current && !current.isDestroyed()) current.close();
  const content = parent.getContentBounds();
  const origin = { x: content.x + viewOffset.x, y: content.y + viewOffset.y };
  const work = screen.getDisplayMatching(content).workArea;
  const popup = new BrowserWindow({
    parent,
    show: false,
    frame: false,
    resizable: false,
    skipTaskbar: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    ...placePopup(anchor, { w: 360, h: 480 }, origin, work),
    webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  current = popup;
  popup.on('blur', () => { if (!popup.isDestroyed()) popup.close(); });
  popup.on('closed', () => { if (current === popup) current = null; });
  try {
    await popup.loadURL(url);
    const size = (await popup.webContents.executeJavaScript(
      '({ w: Math.max(document.documentElement.scrollWidth, document.body ? document.body.scrollWidth : 0), h: Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0) })',
      true,
    )) as { w: number; h: number };
    if (popup.isDestroyed()) return false;
    popup.setBounds(placePopup(anchor, size, origin, work));
    popup.show();
    return true;
  } catch {
    if (!popup.isDestroyed()) popup.close();
    return false;
  }
}
