// Decides whether a document gets the privileged `window.feverdream` API.
// Tab documents (web pages) share the chrome preload, so for them only the
// feverdream: scheme qualifies; a website controls its own query string and
// path and could otherwise ask for the API with `?chrome=1`.
export interface PreloadLocation {
  protocol: string;
  search: string;
  pathname: string;
}

export function shouldExposeApi(loc: PreloadLocation, tabPreload: boolean): boolean {
  if (loc.protocol === 'feverdream:') return true;
  if (tabPreload) return false;
  const q = new URLSearchParams(loc.search);
  return q.get('chrome') === '1' || q.get('rail') === '1' || /\/renderer\/index\.html$/.test(loc.pathname);
}

const TAB_FLAG = '__feverdreamTabPreload';

/** Set by the tab preload before the chrome module evaluates. */
export function markTabPreload(): void {
  (globalThis as Record<string, unknown>)[TAB_FLAG] = true;
}

export function isTabPreload(): boolean {
  return (globalThis as Record<string, unknown>)[TAB_FLAG] === true;
}
