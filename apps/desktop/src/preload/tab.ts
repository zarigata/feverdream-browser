// Preload for every tab WebContentsView.
//
// A single preload handles both kinds of tab documents:
//  - Web pages (http/https): `content.ts` runs its document-start shields,
//    autofill and media features; the FeverDream API is NOT exposed.
//  - Internal pages (feverdream://): `chrome.ts` exposes the typed
//    `window.feverdream` API; content features are inert.
//
// Each document navigation re-executes the preload with the new URL, so a tab
// that moves between web and internal pages always gets the right surface.
import './tab-flag';
import './chrome';
import './content';
