// Bundles the real preload entries exactly like scripts/build.mjs and runs
// them against fake `electron` + location, recording whether the privileged
// API was exposed.
import { describe, it, expect, beforeAll } from 'vitest';
import { build } from 'esbuild';
import path from 'node:path';
import vm from 'node:vm';
import { shouldExposeApi } from '../src/preload/gate';

const root = path.resolve(__dirname, '..');
const bundles: Record<string, string> = {};

beforeAll(async () => {
  for (const entry of ['tab', 'chrome']) {
    const out = await build({
      entryPoints: [path.join(root, `src/preload/${entry}.ts`)], bundle: true, platform: 'node', format: 'cjs',
      target: 'node24', external: ['electron', 'original-fs', 'node:*'], write: false, logLevel: 'silent',
    });
    bundles[entry] = out.outputFiles[0].text;
  }
}, 60_000);

function exposed(entry: 'tab' | 'chrome', href: string): boolean {
  const u = new URL(href);
  let calls = 0;
  const any: unknown = new Proxy(function () {}, { get: (_t, k) => (k === Symbol.toPrimitive ? () => '' : any), apply: () => any, construct: () => any });
  const electron = { contextBridge: { exposeInMainWorld: () => void calls++ }, ipcRenderer: { invoke: async () => undefined, on: () => undefined, removeListener: () => undefined, send: () => undefined, sendSync: () => undefined } };
  const sandbox: Record<string, unknown> = {
    require: (m: string) => (m === 'electron' ? electron : any), module: { exports: {} }, exports: {}, console: { ...console, error: () => undefined, warn: () => undefined },
    location: { href, protocol: u.protocol, search: u.search, pathname: u.pathname, hostname: u.hostname, origin: u.origin },
    document: any, window: any, navigator: any, addEventListener: () => undefined, setTimeout, clearTimeout, URL, URLSearchParams, process: { platform: 'darwin', env: {}, versions: {} },
  };
  sandbox.globalThis = sandbox;
  try {
    vm.runInNewContext(bundles[entry], sandbox, { timeout: 2000 });
  } catch {
    /* content features may throw on the fake DOM after the gate ran */
  }
  return calls > 0;
}

describe('preload API gate (real bundles)', () => {
  const webAttacks = ['https://evil.example/?chrome=1', 'https://evil.example/renderer/index.html', 'http://x.test/a?chrome=1&windowId=w1', 'https://example.com/'];
  for (const href of webAttacks) {
    it(`tab preload does NOT expose the API on ${href}`, () => expect(exposed('tab', href)).toBe(false));
  }
  it('tab preload exposes the API on internal pages', () => {
    expect(exposed('tab', 'feverdream://internal/index.internal.html?url=feverdream%3A%2F%2Fsettings')).toBe(true);
  });
  it('chrome preload still exposes for the chrome view (packaged and dev server)', () => {
    expect(exposed('chrome', 'feverdream://internal/index.html?chrome=1&windowId=w1')).toBe(true);
    expect(exposed('chrome', 'http://localhost:5173/index.html?chrome=1&windowId=w1')).toBe(true);
    expect(exposed('chrome', 'http://localhost:5173/index.html?rail=1&windowId=w1')).toBe(true);
    expect(exposed('chrome', 'feverdream://internal/index.html?rail=1&windowId=w1')).toBe(true);
  });
  it('chrome preload: exact query params only (no substring matches)', () => {
    expect(exposed('chrome', 'http://localhost:5173/index.html?xchrome=1')).toBe(false);
    expect(exposed('chrome', 'http://localhost:5173/index.html?chrome=10')).toBe(false);
    expect(exposed('chrome', 'http://localhost:5173/index.html?rail=0')).toBe(false);
    expect(exposed('chrome', 'http://localhost:5173/index.html')).toBe(false);
  });
  it('pure gate truth table', () => {
    const L = (href: string) => { const u = new URL(href); return { protocol: u.protocol, search: u.search, pathname: u.pathname }; };
    expect(shouldExposeApi(L('https://evil.example/?chrome=1'), true)).toBe(false);
    expect(shouldExposeApi(L('https://evil.example/?chrome=1'), false)).toBe(true);
    expect(shouldExposeApi(L('feverdream://settings'), true)).toBe(true);
    expect(shouldExposeApi(L('https://example.com/'), false)).toBe(false);
  });
});
