import { describe, expect, it } from 'vitest';
import { errorPageInfo } from '../src/shared/url';

const inner = (url: string, code: number, desc: string) =>
  `feverdream://error?url=${encodeURIComponent(url)}&code=${code}&desc=${encodeURIComponent(desc)}`;
const shell = (logical: string) => `?url=${encodeURIComponent(logical)}&windowId=w-1`;

describe('errorPageInfo: the error page shows the failed site and the real error, not its own address', () => {
  it('reads url/code/desc from the wrapped feverdream://error URL (how tabs load it)', () => {
    const site = 'http://127.0.0.1:5123/a?b=1&c=2#h';
    expect(errorPageInfo(shell(inner(site, -102, 'ERR_CONNECTION_REFUSED')))).toEqual({ url: site, code: '-102', desc: 'ERR_CONNECTION_REFUSED' });
  });

  it('still reads direct params (feverdream://error?… loaded without the shell)', () => {
    expect(errorPageInfo('?url=https%3A%2F%2Fx.example%2F&code=-106&desc=ERR_INTERNET_DISCONNECTED')).toEqual({ url: 'https://x.example/', code: '-106', desc: 'ERR_INTERNET_DISCONNECTED' });
  });

  it('falls back to defaults for missing details and never surfaces another internal page as the site', () => {
    expect(errorPageInfo(shell('feverdream://error'))).toEqual({ url: '', code: '-105', desc: 'ERR_NAME_NOT_RESOLVED' });
    expect(errorPageInfo('')).toEqual({ url: '', code: '-105', desc: 'ERR_NAME_NOT_RESOLVED' });
    expect(errorPageInfo(shell('feverdream://errors-log?url=x')).url).toBe('feverdream://errors-log?url=x');
  });
});
