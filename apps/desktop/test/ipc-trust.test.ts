import { describe, it, expect } from 'vitest';
import { isTrustedSenderUrl } from '../src/main/ipc-trust';

const rng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

describe('isTrustedSenderUrl', () => {
  const DEV = 'http://localhost:5173';
  it('truth table', () => {
    const cases: [unknown, string | null, boolean][] = [
      ['feverdream://internal/index.html?chrome=1&windowId=w', null, true],
      ['feverdream://internal/index.internal.html?url=feverdream%3A%2F%2Fsettings', null, true],
      ['FEVERDREAM://internal/index.html', null, true],
      ['https://evil.example/?chrome=1', null, false],
      ['https://evil.example/renderer/index.html', null, false],
      ['http://localhost:5173/index.html?chrome=1', null, false],
      ['http://localhost:5173/index.html?chrome=1', DEV, true],
      ['http://localhost:5173/', `${DEV}/`, true],
      ['http://localhost:5174/index.html', DEV, false],
      ['https://localhost:5173/index.html', DEV, false],
      ['http://localhost.evil.example:5173/', DEV, false],
      ['http://user@localhost:5173/', DEV, true],
      ['chrome-extension://abc/popup.html', DEV, false],
      ['file:///Users/x/index.html', DEV, false],
      ['about:blank', DEV, false],
      ['', DEV, false],
      [undefined, DEV, false],
      [null, DEV, false],
      ['feverdream:', DEV, true],
      ['not a url', DEV, false],
      ['http://localhost:5173/', 'not a url', false],
    ];
    for (const [url, dev, want] of cases) expect(isTrustedSenderUrl(url, dev), `${String(url)} dev=${dev}`).toBe(want);
  });

  for (const seed of [17, 1717, 171717]) {
    it(`seed ${seed}: agrees with an independent origin oracle on 3000 URLs`, () => {
      const r = rng(seed);
      const pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)];
      const devs = [null, 'http://localhost:5173', 'http://127.0.0.1:5173/'];
      let trusted = 0;
      for (let i = 0; i < 3000; i++) {
        const url = `${pick(['feverdream', 'http', 'https', 'chrome-extension', 'file', 'FeverDream'])}://${pick(['internal', 'localhost', '127.0.0.1', 'evil.example', 'localhost.evil.example', ''])}${pick(['', ':5173', ':5174', ':80'])}${pick(['/', '/index.html', '/renderer/index.html', ''])}${pick(['', '?chrome=1', '#x'])}`;
        const dev = pick(devs);
        // Oracle: scheme compare by lowercase prefix; dev match by scheme+host+effective port tuple.
        const scheme = url.slice(0, url.indexOf(':')).toLowerCase();
        // A port with an empty host is not a valid URL, so it can never be a sender.
        const malformed = /^[a-z]+:\/\/:\d/i.test(url);
        let want = !malformed && scheme === 'feverdream';
        if (!want && dev && !malformed) {
          const m = /^([a-z][a-z0-9+.-]*):\/\/([^/:?#]*)(?::(\d+))?/i.exec(url);
          const d = /^([a-z]+):\/\/([^/:?#]*)(?::(\d+))?/i.exec(dev)!;
          const port = (s: string, p?: string) => p ?? (s === 'http' ? '80' : s === 'https' ? '443' : '');
          want = !!m && m[2] !== '' && m[1].toLowerCase() === d[1] && m[2].toLowerCase() === d[2] && port(m[1].toLowerCase(), m[3]) === port(d[1], d[3]);
        }
        const got = isTrustedSenderUrl(url, dev);
        expect(got, `${url} dev=${dev}`).toBe(want);
        if (got) trusted++;
      }
      expect(trusted).toBeGreaterThan(300);
    });
  }
});
