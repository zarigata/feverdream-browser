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

const { registerIpcHandlers, afterSyncedSettings } = await import('../src/main/ipc');
const { IPC } = await import('../src/shared/ipc');
const { SettingsServiceImpl } = await import('../src/main/settings');

function mulberry32(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const orStub = <T extends object>(o: T) => new Proxy(o, { get: (t, k) => (k in t ? (t as Record<string | symbol, unknown>)[k] : stub()) });

function world() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sync-eq-'));
  const settings = new SettingsServiceImpl(path.join(dir, 'settings.json'));
  const layouts: string[] = [];
  const ui: unknown[] = [];
  const windows = {
    list: () => [{ id: 'w1' }, { id: 'w2' }],
    applyLayout: (id: string) => void layouts.push(id),
    broadcast: (ch: string, p: unknown) => { if (ch === IPC.settingsChanged) ui.push(p); },
  };
  const ctx = orStub({ settings, windows, sync: null, vault: null });
  return { ctx, settings, layouts, ui, dir };
}

describe('a layout setting changed locally == the same change arriving via sync (seed 48)', () => {
  it('same final settings, same UI payload, and every window re-laid-out after each layout change', async () => {
    const rnd = mulberry32(48);
    const local = world();
    handlers.clear();
    registerIpcHandlers(orStub({ ctx: local.ctx, windows: local.ctx.windows, devServerUrl: null }) as never);
    const setLocal = handlers.get(IPC.settingsSet)!;
    const synced = world();
    const from = { sender: { id: 1 }, senderFrame: { url: 'feverdream://internal/index.html?chrome=1' } };
    const patches = () => {
      const p: Record<string, unknown> = {};
      if (rnd() < 0.5) p.sidebarVisible = rnd() < 0.5;
      if (rnd() < 0.5) p.showBookmarksBar = rnd() < 0.5;
      if (rnd() < 0.4) p.density = rnd() < 0.5 ? 'compact' : 'comfortable';
      if (rnd() < 0.4) p.tabLayout = rnd() < 0.5 ? 'vertical' : 'horizontal';
      if (rnd() < 0.3) p.soundVolume = rnd() * 3 - 1;
      return p;
    };
    for (let step = 0; step < 60; step++) {
      const patch = patches();
      const beforeLocal = local.layouts.length;
      const beforeSynced = synced.layouts.length;
      const prev = { ...synced.settings.get() };
      await setLocal(from, patch);
      synced.settings.set(patch as never);
      afterSyncedSettings(synced.ctx as never);
      expect(synced.settings.get(), `step ${step}`).toEqual(local.settings.get());
      expect(synced.ui.at(-1)).toEqual(local.ui.at(-1));
      const next = synced.settings.get();
      const layoutChanged = (['sidebarVisible', 'showBookmarksBar', 'density', 'tabLayout'] as const).some((k) => prev[k] !== next[k]);
      if (layoutChanged) {
        expect(local.layouts.slice(beforeLocal).sort(), `local step ${step}`).toEqual(['w1', 'w2']);
        expect(synced.layouts.slice(beforeSynced).sort(), `sync step ${step}`).toEqual(['w1', 'w2']);
      }
    }
    for (const w of [local, synced]) fs.rmSync(w.dir, { recursive: true, force: true });
  });
});
