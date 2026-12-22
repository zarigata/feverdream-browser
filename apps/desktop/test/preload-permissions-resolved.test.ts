// Real chrome preload bundle: permissions.onResolved must listen on
// permissions:resolved and hand the payload to the callback (timeout path).
import { it, expect, beforeAll } from 'vitest';
import { build } from 'esbuild';
import path from 'node:path';
import vm from 'node:vm';
import { IPC } from '../src/shared/ipc';

let bundle = '';
beforeAll(async () => {
  const out = await build({
    entryPoints: [path.join(__dirname, '..', 'src/preload/chrome.ts')], bundle: true, platform: 'node', format: 'cjs',
    target: 'node24', external: ['electron', 'original-fs', 'node:*'], write: false, logLevel: 'silent',
  });
  bundle = out.outputFiles[0].text;
}, 60_000);

it('onResolved subscribes to permissions:resolved, delivers {id}, and unsubscribes', () => {
  const listeners = new Map<string, Set<(...a: unknown[]) => void>>();
  let api: { permissions: { onResolved: (cb: (ev: { id: string }) => void) => () => void } } | null = null;
  const electron = {
    contextBridge: { exposeInMainWorld: (_k: string, v: typeof api) => { api = v; } },
    ipcRenderer: {
      invoke: async () => undefined, send: () => undefined, sendSync: () => undefined,
      on: (ch: string, fn: (...a: unknown[]) => void) => { if (!listeners.has(ch)) listeners.set(ch, new Set()); listeners.get(ch)!.add(fn); },
      removeListener: (ch: string, fn: (...a: unknown[]) => void) => listeners.get(ch)?.delete(fn),
    },
  };
  const href = 'feverdream://internal/index.html?chrome=1&windowId=w1';
  const u = new URL(href);
  const sandbox: Record<string, unknown> = {
    require: (m: string) => (m === 'electron' ? electron : {}), module: { exports: {} }, exports: {}, console,
    location: { href, protocol: u.protocol, search: u.search, pathname: u.pathname, hostname: u.hostname, origin: u.origin },
    window: {}, document: {}, navigator: {}, addEventListener: () => undefined, setTimeout, clearTimeout, URL, URLSearchParams,
    process: { platform: 'darwin', env: {}, versions: {} },
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(bundle, sandbox, { timeout: 2000 });
  expect(api).not.toBeNull();
  const seen: string[] = [];
  const off = api!.permissions.onResolved(({ id }) => seen.push(id));
  const chan = listeners.get(IPC.permissionsResolved);
  expect(chan?.size).toBe(1);
  for (const fn of chan!) fn({}, { id: 'p-1' });
  expect(seen).toEqual(['p-1']);
  off();
  expect(listeners.get(IPC.permissionsResolved)?.size ?? 0).toBe(0);
});
