import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ protocol: {}, net: {}, BaseWindow: class {}, WebContentsView: class {}, screen: {}, session: {}, app: { getPath: () => '/tmp' }, shell: {} }));
vi.mock('../src/main/logger', () => ({ log: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
vi.mock('../src/main/tab', () => ({ INTERNAL_TITLES: {}, Tab: class {} }));
const { createRendererPaths } = await import('../src/main/protocol');
const { WindowManager } = await import('../src/main/windows');
const { errorPageInfo, restorableUrl } = await import('../src/shared/url');

function mulberry32(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const PIECES = ['a', 'Z', '0', '+', ' ', '%20', '%2B', '%', '&', '=', '#', '?', '/', ';', ',', "'", '"', '~', 'é', '日本', '😀', 'url=feverdream://x', '&code=1', '%25', '..', '\\'];

/** The URL Chromium hands to did-fail-load is already normalised, so pass candidates through URL first. */
function siteUrl(rnd: () => number): string {
  let tail = '';
  const n = Math.floor(rnd() * 12);
  for (let i = 0; i < n; i++) tail += PIECES[Math.floor(rnd() * PIECES.length)];
  const scheme = rnd() < 0.5 ? 'http' : 'https';
  return new URL(`${scheme}://h${Math.floor(rnd() * 9)}.example:${rnd() < 0.3 ? 8080 : 443}/${tail}`).href;
}

describe('failed URL survives tab -> error address -> shell document -> error page and session (seeds 73, 7373, 737373)', () => {
  const paths = createRendererPaths('/r', null);
  const wm = Object.assign(Object.create(WindowManager.prototype), { paths, focusedWindowId: 'w-1' }) as InstanceType<typeof WindowManager>;
  for (const seed of [73, 7373, 737373]) {
    it(`seed ${seed}: 300 URLs round-trip exactly through both readers`, () => {
      const rnd = mulberry32(seed);
      for (let i = 0; i < 300; i++) {
        const site = siteUrl(rnd);
        const code = -100 - Math.floor(rnd() * 30);
        const desc = rnd() < 0.5 ? 'ERR_CONNECTION_REFUSED' : 'ERR & weird + desc';
        // Same construction as Tab's did-fail-load handler.
        const errUrl = `feverdream://error?url=${encodeURIComponent(site)}&code=${code}&desc=${encodeURIComponent(desc)}`;
        const doc = wm.getInternalDocumentUrl(errUrl, 'w-1');
        expect(doc, site).toBeTruthy();
        const shown = errorPageInfo(new URL(doc!).search);
        expect(shown, `${site}\n${doc}`).toEqual({ url: site, code: String(code), desc });
        expect(restorableUrl(errUrl), site).toBe(site);
      }
    });
  }
});
