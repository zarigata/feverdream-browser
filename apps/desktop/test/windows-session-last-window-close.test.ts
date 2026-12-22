import { describe, it, expect, vi, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

vi.mock('electron', () => ({ BaseWindow: class {}, WebContentsView: class {}, screen: {}, session: { fromPartition: () => ({ clearStorageData: async () => undefined }) }, app: { getPath: () => '/tmp' } }));
vi.mock('../src/main/logger', () => ({ log: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
const { WindowManager } = await import('../src/main/windows');
const { Db } = await import('../src/main/db');

type Row = { url: string; title: string; favicon: string | null; pinned: boolean; muted: boolean; groupId: string | null };
const tab = (url: string, over: Partial<Row> = {}): Row => ({ url, title: url, favicon: null, pinned: false, muted: false, groupId: null, ...over });

const dirs: string[] = [];
const dbs: InstanceType<typeof Db>[] = [];
afterEach(() => {
  for (const d of dbs.splice(0)) d.close();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

/** A disposable profile: the DB file survives "restarts" (new WindowManager on the same file). */
function profile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sess-'));
  dirs.push(dir);
  return path.join(dir, 'p.db');
}

function boot(dbFile: string, windows: { id: string; private?: boolean; tabs: Row[] }[]) {
  const db = new Db(dbFile);
  dbs.push(db);
  const tabs = new Map(windows.map((w) => [w.id, w.tabs]));
  const view = () => ({ webContents: { isDestroyed: () => false, close: () => undefined } });
  const records = new Map(windows.map((w) => {
    let destroyed = false;
    return [w.id, { id: w.id, private: !!w.private, partition: w.private ? `private:${w.id}` : 'persist:feverdream', base: { isDestroyed: () => destroyed, destroy: () => { destroyed = true; } }, chromeView: view(), railView: view(), sidebarView: view() }];
  }));
  const wm = Object.create(WindowManager.prototype) as InstanceType<typeof WindowManager> & Record<string, unknown>;
  Object.assign(wm, {
    records,
    focusedWindowId: windows[0]?.id ?? null,
    isQuitting: false,
    ctx: {
      db,
      bus: { emit: () => undefined },
      tabs: { onWindowClosed: (id: string) => tabs.delete(id) },
      sidebar: { onWindowClosed: () => undefined },
      miniPlayer: { onWindowClosed: () => undefined },
    },
    tabManager: { captureState: (id: string) => tabs.get(id) ?? [] },
  });
  /** Native close of a window: base is destroyed, then Electron emits `closed`. */
  const closeWindow = (id: string) => {
    const rec = records.get(id)!;
    rec.base.destroy();
    (wm as unknown as { handleWindowClosed: (i: string, r: unknown) => void }).handleWindowClosed(id, rec);
  };
  const saved = () => db.all<{ url: string }>("SELECT url FROM tab_sessions WHERE window_id = 'last' ORDER BY position").map((r) => r.url);
  return { wm, closeWindow, saved, db };
}

describe('session survives closing the last window (Windows/Linux quit path)', () => {
  it('close last window -> before-quit save -> restart sees the tabs just closed, not the stale session', () => {
    const file = profile();
    const run1 = boot(file, [{ id: 'w1', tabs: [tab('https://old.example/')] }]);
    run1.wm.saveSession();
    run1.db.close(); dbs.pop();

    const run2 = boot(file, [{ id: 'w1', tabs: [tab('https://a.example/'), tab('https://b.example/', { pinned: true })] }]);
    run2.closeWindow('w1');
    run2.wm.saveSession();
    run2.db.close(); dbs.pop();

    expect(boot(file, []).saved()).toEqual(['https://a.example/', 'https://b.example/']);
  });

  it('closing a non-last window does not overwrite the session; the last one does', () => {
    const { closeWindow, saved, wm } = boot(profile(), [
      { id: 'w1', tabs: [tab('https://one.example/')] },
      { id: 'w2', tabs: [tab('https://two.example/')] },
    ]);
    wm.saveSession();
    expect(saved()).toEqual(['https://one.example/']);
    closeWindow('w1');
    expect(saved()).toEqual(['https://one.example/']);
    closeWindow('w2');
    expect(saved()).toEqual(['https://two.example/']);
  });

  it('private windows never write; a private window still open does not count as "another normal window"', () => {
    const { closeWindow, saved } = boot(profile(), [
      { id: 'w1', tabs: [tab('https://normal.example/')] },
      { id: 'p1', private: true, tabs: [tab('https://secret.example/')] },
    ]);
    closeWindow('w1');
    expect(saved()).toEqual(['https://normal.example/']);
    closeWindow('p1');
    expect(saved()).toEqual(['https://normal.example/']);
  });

  it('while quitting, window closes do not overwrite the before-quit save', () => {
    const { wm, closeWindow, saved } = boot(profile(), [
      { id: 'w1', tabs: [tab('https://focused.example/')] },
      { id: 'w2', tabs: [tab('https://other.example/')] },
    ]);
    wm.setQuitting(true);
    wm.saveSession();
    closeWindow('w1');
    closeWindow('w2');
    expect(saved()).toEqual(['https://focused.example/']);
  });
});
