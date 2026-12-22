// The chrome UI lives in a native view stacked above the page. Its height is
// measured here (titlebar, private banner, group bar, find/save bars all
// count) and reported to the main process, together with how far any open
// popover extends below the strip, so nothing is ever clipped or hidden
// behind the page.
import { useEffect, type RefObject } from 'react';

/** Elements that cover the whole window (modal backdrops). */
const FULL = '.modal-backdrop, .cmd-backdrop, .tab-menu-backdrop';
/** Floating elements that only need the view to reach their bottom edge. */
const PARTIAL = '.popover, .suggestions, .tab-menu, .titlebar-menu, .permission-toast, .toast-stack > *, [data-chrome-overlay]';

export function measureOverlay(doc: Document): number | 'full' {
  if (doc.querySelector(FULL)) return 'full';
  let bottom = 0;
  doc.querySelectorAll(PARTIAL).forEach((el) => {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) bottom = Math.max(bottom, Math.ceil(r.bottom + 8));
  });
  return bottom;
}

export function useChromeMetrics(rootRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    let frame = 0;
    let last = '';
    const report = () => {
      frame = 0;
      const height = Math.ceil(root.getBoundingClientRect().height);
      const overlay = measureOverlay(document);
      document.documentElement.style.setProperty('--fd-chrome-h', `${height}px`);
      const key = `${height}|${overlay}`;
      if (key === last) return;
      last = key;
      void window.feverdream?.chrome?.setMetrics(height, overlay);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(report);
    };
    const resize = new ResizeObserver(schedule);
    resize.observe(root);
    const mutations = new MutationObserver(schedule);
    mutations.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'] });
    window.addEventListener('resize', schedule);
    const offHeight = window.feverdream?.chrome?.onWindowHeight((h) => {
      document.documentElement.style.setProperty('--fd-win-h', `${Math.max(0, Math.round(h))}px`);
      schedule();
    });
    schedule();
    return () => {
      offHeight?.();
      resize.disconnect();
      mutations.disconnect();
      window.removeEventListener('resize', schedule);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [rootRef]);
}
