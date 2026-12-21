import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { EventBus } from '../src/main/events';
import { SettingsServiceImpl } from '../src/main/settings';
import { SidebarService } from '../src/main/sidebar';
import type { AppContext } from '../src/main/contracts';
import { DEFAULT_SIDEBAR_APPS } from '../src/shared/defaults';
import type { SidebarApp } from '../src/shared/types';

let tmp = '';
let db: Db;

function makeCtx(): { ctx: AppContext; bus: EventBus } {
  const database = new Db(path.join(tmp, 'sidebar.db'));
  db = database;
  const settingsPath = path.join(tmp, 'settings.json');
  const settings = new SettingsServiceImpl(settingsPath);
  const bus = new EventBus();
  const ctx = { db: database, bus, settings, settingsPath } as unknown as AppContext;
  return { ctx, bus };
}

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sidebar-test-'));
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

describe('SidebarService', () => {
  it('seeds default apps ordered by sort_order', () => {
    const { ctx } = makeCtx();
    const svc = new SidebarService(ctx);
    const list = svc.list();
    expect(list).toHaveLength(DEFAULT_SIDEBAR_APPS.length);
    expect(list.map((a) => a.id)).toEqual(DEFAULT_SIDEBAR_APPS.map((a) => a.id));
    expect(list.map((a) => a.order)).toEqual([...list.map((a) => a.order)].sort((a, b) => a - b));
    expect(list[0].partition).toBe('persist:sidebar:youtube');
    expect(list[0].pinned).toBe(true);
    expect(list.find((a) => a.id === 'whatsapp')?.notifications).toBe(true);

    // Does not reseed on restart.
    const svc2 = new SidebarService(ctx);
    expect(svc2.list()).toHaveLength(DEFAULT_SIDEBAR_APPS.length);
  });

  it('stays empty across restart after the user removes every app', async () => {
    const { ctx } = makeCtx();
    const svc = new SidebarService(ctx);
    for (const app of svc.list()) await svc.remove(app.id);
    expect(svc.list()).toHaveLength(0);
    db.close();
    const svc2 = new SidebarService(makeCtx().ctx);
    expect(svc2.list()).toHaveLength(0);
  });

  it('adds with slug id + partition, updates, reorders and removes', async () => {
    const { ctx } = makeCtx();
    const changes: SidebarApp[][] = [];
    const svc = new SidebarService(ctx, { onChanged: (apps) => changes.push(apps) });
    const baseCount = svc.list().length;

    const added = svc.add({ name: 'My App!', url: 'https://myapp.example', icon: 'star', notifications: true });
    expect(added.id).toBe('my-app');
    expect(added.partition).toBe('persist:sidebar:my-app');
    expect(added.icon).toBe('star');
    expect(added.notifications).toBe(true);
    expect(added.enabled).toBe(true);
    expect(added.order).toBe(baseCount);
    expect(svc.list()).toHaveLength(baseCount + 1);
    expect(changes.length).toBeGreaterThan(0);

    // Duplicate slug gets a suffix.
    const added2 = svc.add({ name: 'My App!', url: 'https://myapp2.example' });
    expect(added2.id).toBe('my-app-2');
    expect(added2.partition).toBe('persist:sidebar:my-app-2');

    const updated = svc.update(added.id, { name: 'Renamed', enabled: false, badge: 4 });
    expect(updated?.name).toBe('Renamed');
    expect(updated?.enabled).toBe(false);
    expect(updated?.badge).toBe(4);
    expect(updated?.url).toBe('https://myapp.example/');
    expect(svc.list().find((a) => a.id === added.id)?.name).toBe('Renamed');
    expect(svc.update('missing', { name: 'x' })).toBeNull();

    const ids = svc.list().map((a) => a.id).reverse();
    svc.reorder(ids);
    expect(svc.list().map((a) => a.id)).toEqual(ids);

    await svc.remove(added2.id);
    expect(svc.list().find((a) => a.id === added2.id)).toBeUndefined();
    expect(svc.list()).toHaveLength(baseCount + 1);
  });

  it('tracks active transitions and fires onOpen/onClose callbacks', async () => {
    const { ctx, bus } = makeCtx();
    const onOpen = vi.fn();
    const onClose = vi.fn();
    const onChanged = vi.fn();
    const svc = new SidebarService(ctx, { onOpen, onClose, onChanged });
    const activeEvents: (string | null)[] = [];
    bus.on('sidebar:active', (p) => activeEvents.push(p.appId));

    expect(svc.active()).toBeNull();

    await svc.open('youtube', 'win-1');
    expect(svc.active()).toBe('youtube');
    expect(onOpen).toHaveBeenCalledWith('youtube', 'win-1');
    expect(activeEvents.at(-1)).toBe('youtube');

    // Opening a missing app does nothing.
    await svc.open('nope');
    expect(svc.active()).toBe('youtube');
    expect(onOpen).toHaveBeenCalledTimes(1);

    // Switching active app still emits and calls onOpen.
    await svc.open('whatsapp', 'win-1');
    expect(svc.active()).toBe('whatsapp');
    expect(onOpen).toHaveBeenLastCalledWith('whatsapp', 'win-1');
    expect(activeEvents.at(-1)).toBe('whatsapp');

    // Closing a non-active app calls onClose but keeps active.
    await svc.close('youtube');
    expect(onClose).toHaveBeenLastCalledWith('youtube');
    expect(svc.active()).toBe('whatsapp');

    // Closing the active app clears active and emits null.
    await svc.close('whatsapp');
    expect(svc.active()).toBeNull();
    expect(activeEvents.at(-1)).toBeNull();
    expect(onClose).toHaveBeenLastCalledWith('whatsapp');
    expect(onClose).toHaveBeenCalledTimes(2);

    // setActive and window-close cleanup.
    svc.setActive('youtube', 'win-2');
    expect(svc.active()).toBe('youtube');
    expect(activeEvents.at(-1)).toBe('youtube');
    svc.onWindowClosed('win-1');
    expect(svc.active()).toBe('youtube');
    svc.onWindowClosed('win-2');
    expect(svc.active()).toBeNull();
    expect(onClose).toHaveBeenLastCalledWith('youtube');
    expect(activeEvents.at(-1)).toBeNull();

    // Removing the active app clears active and calls onClose.
    await svc.open('gmail');
    expect(svc.active()).toBe('gmail');
    await svc.remove('gmail');
    expect(svc.active()).toBeNull();
    expect(onClose).toHaveBeenLastCalledWith('gmail');
    expect(activeEvents.at(-1)).toBeNull();
  });
});
