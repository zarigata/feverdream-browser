import { describe, expect, it } from 'vitest';
import { restorableUrl } from '../src/shared/url';

const errPage = (url: string, code = -102, desc = 'ERR_CONNECTION_REFUSED') =>
  `feverdream://error?url=${encodeURIComponent(url)}&code=${code}&desc=${encodeURIComponent(desc)}`;

describe('restorableUrl: session never persists the error page instead of the page', () => {
  it('maps an error page back to the original http(s) URL, query and hash intact', () => {
    for (const u of ['http://127.0.0.1:51082/run1-alpha', 'https://ex.com/a?b=1&c=%20d#frag', 'HTTPS://Ex.com/']) {
      expect(restorableUrl(errPage(u))).toBe(u);
    }
  });

  it('leaves normal and other internal URLs untouched', () => {
    for (const u of ['https://ex.com/', 'feverdream://newtab', 'feverdream://settings?x=1', 'about:blank', '']) {
      expect(restorableUrl(u)).toBe(u);
    }
  });

  it('keeps the error page when the embedded target is missing or not http(s)', () => {
    for (const u of ['feverdream://error?code=-102', errPage('javascript:alert(1)'), errPage('file:///etc/passwd'), errPage('')]) {
      expect(restorableUrl(u)).toBe(u);
    }
  });
});
