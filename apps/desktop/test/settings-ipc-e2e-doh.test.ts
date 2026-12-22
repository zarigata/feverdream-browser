import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const handlers = new Map<string, (event: unknown, ...args: unknown[]) => Promise<unknown>>();
const stub = (): unknown => new Proxy(function () {}, { get: (_t, k) => (k === 'then' ? undefined : stub()), apply: () => stub() });
vi.mock('electron', () => ({
  ipcMain: { handle: (ch: string, fn: (event: unknown, ...a: unknown[]) => Promise<unknown>) => void handlers.set(ch, fn), on: () => undefined },
  BrowserWindow: stub(), app: stub(), clipboard: stub(), dialog: stub(), shell: stub(), session: stub(), screen: stub(), net: stub(), protocol: stub(),
  BaseWindow: class {}, WebContentsView: class {}, nativeTheme: stub(), Notification: stub(), webContents: stub(), systemPreferences: stub(),
}));
vi.mock('../src/main/logger', () => ({ log: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));

const { registerIpcHandlers } = await import('../src/main/ipc');
const { IPC } = await import('../src/shared/ipc');
const { SettingsServiceImpl, readEarlySettings } = await import('../src/main/settings');
const { resolveDohUrl } = await import('../src/shared/doh');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-ipc-e2e-'));
const file = path.join(dir, 'settings.json');
const settings = new SettingsServiceImpl(file);
const sentToUi: { channel: string; payload: Record<string, unknown> }[] = [];
const orStub = <T extends object>(o: T) => new Proxy(o, { get: (t, k) => (k in t ? (t as Record<string | symbol, unknown>)[k] : stub()) });
const windows = { list: () => [], applyLayout() {}, broadcast: (channel: string, payload: Record<string, unknown>) => void sentToUi.push({ channel, payload }) };
const ctx = orStub({ settings, windows, sync: null, vault: null });
registerIpcHandlers(orStub({ ctx, windows, devServerUrl: null }) as never);

const fromChrome = { sender: { id: 1 }, senderFrame: { url: 'feverdream://internal/index.internal.html?url=feverdream%3A%2F%2Fsettings' } };
const set = (patch: Record<string, unknown>) => handlers.get(IPC.settingsSet)!(fromChrome, patch);
const lastUi = () => sentToUi.filter((m) => m.channel === IPC.settingsChanged).at(-1)?.payload;

describe('Settings page -> IPC -> service -> disk -> UI broadcast -> next boot (DoH)', () => {
  it('picking Quad9 in the dropdown reaches the UI broadcast, the file and the boot-time resolver', async () => {
    const quad9 = 'https://dns.quad9.net/dns-query';
    await set({ dohEnabled: true, dohProvider: quad9, dohStrict: true });
    expect(lastUi()).toMatchObject({ dohEnabled: true, dohStrict: true });
    expect(resolveDohUrl(lastUi()!.dohProvider as string)).toBe(quad9);
    const early = readEarlySettings(file);
    expect([early.dohEnabled, early.dohStrict, resolveDohUrl(early.dohProvider)]).toEqual([true, true, quad9]);
  });

  it('a non-https provider from the page is rejected: UI and boot keep the previous provider', async () => {
    const before = resolveDohUrl(settings.get().dohProvider);
    await set({ dohProvider: 'http://evil.example/dns-query' });
    expect(resolveDohUrl(lastUi()!.dohProvider as string)).toBe(before);
    expect(resolveDohUrl(readEarlySettings(file).dohProvider)).toBe(before);
  });

  it('out-of-range numbers are clamped before the UI sees them', async () => {
    await set({ soundVolume: 7, autoSleepMinutes: -3.7, sidebarWidth: 9999 });
    expect(lastUi()).toMatchObject({ soundVolume: 1, autoSleepMinutes: 0, sidebarWidth: 80 });
    const disk = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect([disk.soundVolume, disk.autoSleepMinutes, disk.sidebarWidth]).toEqual([1, 0, 80]);
  });

  it('a web page cannot change settings at all', async () => {
    const n = sentToUi.length;
    await expect(handlers.get(IPC.settingsSet)!({ sender: { id: 9 }, senderFrame: { url: 'https://evil.example/' } }, { dohEnabled: false })).rejects.toThrow('untrusted sender');
    expect(sentToUi.length).toBe(n);
    expect(readEarlySettings(file).dohEnabled).toBe(true);
  });
});
