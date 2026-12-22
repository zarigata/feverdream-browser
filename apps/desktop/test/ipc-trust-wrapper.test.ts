import { describe, it, expect, vi } from 'vitest';

const handlers = new Map<string, (event: unknown, ...args: unknown[]) => Promise<unknown>>();
const stub = (): unknown => new Proxy(function () {}, { get: (_t, k) => (k === 'then' ? undefined : stub()), apply: () => stub() });
vi.mock('electron', () => ({
  ipcMain: { handle: (ch: string, fn: (event: unknown, ...a: unknown[]) => Promise<unknown>) => void handlers.set(ch, fn), on: () => undefined },
  BrowserWindow: stub(), app: stub(), clipboard: stub(), dialog: stub(), shell: stub(), session: stub(), screen: stub(), net: stub(), protocol: stub(),
  BaseWindow: class {}, WebContentsView: class {}, nativeTheme: stub(), Notification: stub(), webContents: stub(), systemPreferences: stub(),
}));

const { registerIpcHandlers } = await import('../src/main/ipc');
const { IPC } = await import('../src/shared/ipc');

describe('privileged IPC rejects untrusted senders (real wrapper)', () => {
  let relaunches = 0;
  registerIpcHandlers(new Proxy({ appRelaunch: () => void relaunches++, devServerUrl: 'http://localhost:5173' }, {
    get: (t, k) => (k in t ? (t as Record<string | symbol, unknown>)[k] : stub()),
  }) as never);
  const call = (url: string | undefined) => handlers.get(IPC.appRelaunch)!({ sender: { id: 1 }, senderFrame: url === undefined ? null : { url } });

  it('registered the channel', () => expect(handlers.has(IPC.appRelaunch)).toBe(true));

  it('web pages, extension pages and frameless events are refused before the handler runs', async () => {
    for (const url of ['https://evil.example/?chrome=1', 'chrome-extension://abc/popup.html', 'http://localhost:5174/', undefined]) {
      await expect(call(url), String(url)).rejects.toThrow('untrusted sender');
    }
    expect(relaunches).toBe(0);
  });

  it('browser UI (packaged + dev server) and internal pages are allowed', async () => {
    await call('feverdream://internal/index.html?chrome=1&windowId=w');
    await call('feverdream://internal/index.internal.html?url=feverdream%3A%2F%2Fsettings');
    await call('http://localhost:5173/index.html?chrome=1');
    expect(relaunches).toBe(3);
  });
});
