import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { EventBus } from '../src/main/events';
import { SettingsServiceImpl } from '../src/main/settings';
import { MediaService } from '../src/main/media';
import { IPC } from '../src/shared/ipc';
import type { AppContext } from '../src/main/contracts';
import type { MediaInfo } from '../src/shared/types';

let tmp = '';
let db: Db;
let send: ReturnType<typeof vi.fn>;
let setMuted: ReturnType<typeof vi.fn>;
let tabsState: { id: string; url: string; isMuted: boolean }[];

function makeCtx(): AppContext {
  db = new Db(path.join(tmp, 'media.db'));
  const settingsPath = path.join(tmp, 'settings.json');
  const settings = new SettingsServiceImpl(settingsPath);
  const bus = new EventBus();
  send = vi.fn();
  setMuted = vi.fn(async (tabId: string, muted: boolean) => {
    const t = tabsState.find((x) => x.id === tabId);
    if (t) t.isMuted = muted;
  });
  const tabs = {
    get: (tabId: string) => tabsState.find((t) => t.id === tabId) ?? null,
    list: () => tabsState,
    getTabWebContents: (tabId: string) => (tabsState.some((t) => t.id === tabId) ? { send } : null),
    setMuted,
  };
  return { db, bus, settings, settingsPath, tabs } as unknown as AppContext;
}

function media(partial: Partial<MediaInfo> = {}): Partial<MediaInfo> {
  return {
    title: 'Song A',
    artist: 'Artist',
    album: null,
    artwork: null,
    playing: true,
    currentTime: 10,
    duration: 200,
    volume: 0.8,
    muted: false,
    url: 'https://music.example/song',
    site: 'music.example',
    isVideo: false,
    hasNext: true,
    hasPrev: true,
    ...partial,
  };
}

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-media-test-'));
  tabsState = [
    { id: 't1', url: 'https://music.example/song', isMuted: false },
    { id: 't2', url: 'https://video.example/watch', isMuted: false },
  ];
});

afterEach(() => {
  db?.close();
  db = undefined as unknown as Db;
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
});

describe('MediaService', () => {
  it('tracks media per tab, sorts playing first, and emits debounced changes', () => {
    vi.useFakeTimers();
    try {
      const ctx = makeCtx();
      const changes: MediaInfo[][] = [];
      const svc = new MediaService(ctx, { onChanged: (items) => changes.push(items) });
      svc.init();

      svc.update('t1', media({ title: 'Zeta', playing: false }));
      svc.update('t2', media({ title: 'Zulu', playing: true, site: 'video.example' }));
      expect(svc.list().map((m) => m.tabId)).toEqual(['t2', 't1']);
      expect(changes).toHaveLength(0);

      vi.advanceTimersByTime(100);
      expect(changes).toHaveLength(1);
      expect(changes[0]).toHaveLength(2);

      // Partial updates merge with existing state.
      svc.update('t1', { currentTime: 42, playing: true });
      vi.advanceTimersByTime(100);
      const t1 = svc.list().find((m) => m.tabId === 't1');
      expect(t1?.currentTime).toBe(42);
      expect(t1?.title).toBe('Zeta');
      expect(t1?.volume).toBe(0.8);
      expect(svc.list()[0].tabId).toBe('t1');

      // removeTab removes and emits.
      svc.removeTab('t2');
      vi.advanceTimersByTime(100);
      expect(svc.list().map((m) => m.tabId)).toEqual(['t1']);
      // Alias works.
      svc.onTabClosed('t1');
      vi.advanceTimersByTime(100);
      expect(svc.list()).toHaveLength(0);
      // Non-existent tab removal is a no-op.
      const before = changes.length;
      svc.removeTab('ghost');
      vi.advanceTimersByTime(100);
      expect(changes.length).toBe(before);
    } finally {
      vi.useRealTimers();
    }
  });

  it('forwards playback commands to the tab webContents and updates state optimistically', () => {
    vi.useFakeTimers();
    try {
      const ctx = makeCtx();
      const changes: MediaInfo[][] = [];
      const svc = new MediaService(ctx, { onChanged: (items) => changes.push(items) });
      svc.update('t1', media({ playing: true, muted: false, volume: 0.5, currentTime: 10, duration: 100 }));

      svc.command('t1', { command: 'pause' });
      expect(send).toHaveBeenCalledWith(IPC.contentMediaCommand, { command: 'pause', value: undefined });
      expect(svc.list()[0].playing).toBe(false);

      svc.command('t1', { command: 'play' });
      expect(svc.list()[0].playing).toBe(true);

      svc.command('t1', { command: 'toggle' });
      expect(svc.list()[0].playing).toBe(false);
      svc.command('t1', { command: 'toggle' });
      expect(svc.list()[0].playing).toBe(true);

      svc.command('t1', { command: 'mute' });
      expect(svc.list()[0].muted).toBe(true);

      svc.command('t1', { command: 'volume', value: 2 });
      expect(svc.list()[0].volume).toBe(1);
      svc.command('t1', { command: 'volume', value: -1 });
      expect(svc.list()[0].volume).toBe(0);

      svc.command('t1', { command: 'seek', value: 250 });
      expect(svc.list()[0].currentTime).toBe(100);
      svc.command('t1', { command: 'seek', value: 30 });
      expect(svc.list()[0].currentTime).toBe(30);

      svc.command('t1', { command: 'next' });
      expect(send).toHaveBeenLastCalledWith(IPC.contentMediaCommand, { command: 'next', value: undefined });

      // Command for unknown tab still sends if webContents exists, does not throw without it.
      svc.command('ghost', { command: 'pause' });
      expect(send).toHaveBeenCalledTimes(10);

      vi.advanceTimersByTime(100);
      expect(changes.length).toBeGreaterThan(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('persists per-site mute prefs and mutes matching tabs', async () => {
    vi.useFakeTimers();
    try {
      const ctx = makeCtx();
      const svc = new MediaService(ctx);
      expect(svc.getSiteMuted('music.example')).toBeNull();
      expect(svc.sitePrefs()).toEqual({});

      svc.update('t1', media({ site: 'music.example', muted: false }));
      svc.update('t2', media({ site: 'video.example', muted: false }));

      svc.setSiteMuted('music.example', true);
      expect(svc.getSiteMuted('music.example')).toBe(true);
      expect(svc.sitePrefs()).toEqual({ 'music.example': { muted: true } });
      expect(svc.list().find((m) => m.tabId === 't1')?.muted).toBe(true);
      expect(svc.list().find((m) => m.tabId === 't2')?.muted).toBe(false);
      expect(setMuted).toHaveBeenCalledWith('t1', true);
      expect(setMuted).not.toHaveBeenCalledWith('t2', true);

      // Row persisted in SQLite.
      const row = ctx.db.get<{ muted: number }>('SELECT muted FROM media_site_prefs WHERE site = ?', 'music.example');
      expect(row?.muted).toBe(1);

      // A newly reported muted=false for the site stays muted.
      svc.update('t1', media({ site: 'music.example', muted: false }));
      expect(svc.list().find((m) => m.tabId === 't1')?.muted).toBe(true);

      // Unmute flips it back.
      svc.setSiteMuted('music.example', false);
      expect(svc.getSiteMuted('music.example')).toBe(false);
      expect(svc.list().find((m) => m.tabId === 't1')?.muted).toBe(false);
      expect(setMuted).toHaveBeenCalledWith('t1', false);

      // Fresh instance reads persisted prefs.
      svc.setSiteMuted('video.example', true);
      const svc2 = new MediaService(makeCtx());
      expect(svc2.getSiteMuted('video.example')).toBe(true);
      expect(svc2.sitePrefs()).toEqual({ 'music.example': { muted: false }, 'video.example': { muted: true } });

      vi.advanceTimersByTime(100);
    } finally {
      vi.useRealTimers();
    }
  });
});
