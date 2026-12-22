import { describe, it, expect, vi, beforeEach } from 'vitest';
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
const { Db } = await import('../src/main/db');

const orStub = <T extends object>(o: T) => new Proxy(o, { get: (t, k) => (k in t ? (t as Record<string | symbol, unknown>)[k] : stub()) });
const fromChrome = { sender: { id: 1 }, senderFrame: { url: 'feverdream://internal/index.html?chrome=1&windowId=w1' } };

function boot(damaged: boolean) {
  handlers.clear();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-qnotice-'));
  const p = path.join(dir, 'feverdream.db');
  if (damaged) fs.writeFileSync(p, 'SQLite format 3\0' + 'garbage'.repeat(200));
  const db = new Db(p);
  const windows = { list: () => [], applyLayout() {}, broadcast() {} };
  registerIpcHandlers(orStub({ ctx: orStub({ db, windows }), windows, devServerUrl: null }) as never);
  const pending = () => handlers.get(IPC.appNotificationsPending)!(fromChrome) as Promise<{ id: string; message?: string }[]>;
  return { db, pending, dir };
}

describe('quarantined database reaches the user once via the chrome UI notice queue (variation 79)', () => {
  beforeEach(() => handlers.clear());

  it('damaged DB: first chrome UI gets one notice naming the kept backup; later windows get none', async () => {
    const { db, pending, dir } = boot(true);
    expect(db.quarantinedBackup).not.toBeNull();
    const first = await pending();
    expect(first.map((n) => n.id)).toEqual(['db-quarantined']);
    expect(first[0].message).toContain(path.basename(db.quarantinedBackup!));
    expect(fs.existsSync(db.quarantinedBackup!)).toBe(true);
    expect(await pending()).toEqual([]);
    db.close(); fs.rmSync(dir, { recursive: true, force: true });
  });

  it('healthy DB: no notice', async () => {
    const { db, pending, dir } = boot(false);
    expect(await pending()).toEqual([]);
    db.close(); fs.rmSync(dir, { recursive: true, force: true });
  });
});
