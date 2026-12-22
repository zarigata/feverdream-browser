import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { DownloadsRepo } from '../src/main/downloads';
import type { AppContext } from '../src/main/contracts';
import type { DownloadItem } from '../src/shared/types';

const dirs: string[] = [];
let db: Db | undefined;

function openRepo(dir: string) {
  db = new Db(path.join(dir, 'test.db'));
  return new DownloadsRepo({ db } as unknown as AppContext);
}

function item(id: string, state: DownloadItem['state'], over: Partial<DownloadItem> = {}): DownloadItem {
  return {
    id, url: `https://example.com/${id}.zip`, filename: `${id}.zip`, savePath: `/dl/${id}.zip`,
    totalBytes: 1000, receivedBytes: 0, state, paused: state === 'paused',
    startTime: 1000, mimeType: 'application/zip', danger: false,
    ...over,
  };
}

afterEach(() => {
  db?.close();
  db = undefined;
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

describe('DownloadsRepo state machine: terminal states absorb stale events', () => {
  it('progressing → paused → progressing → completed sequence persists', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dl-'));
    dirs.push(dir);
    const repo = openRepo(dir);
    repo.upsert(item('a', 'progressing', { receivedBytes: 100 }));
    expect(repo.get('a')?.state).toBe('progressing');
    repo.upsert(item('a', 'paused', { receivedBytes: 200 }));
    expect(repo.get('a')?.state).toBe('paused');
    repo.upsert(item('a', 'progressing', { receivedBytes: 500 }));
    expect(repo.get('a')?.state).toBe('progressing');
    repo.upsert(item('a', 'completed', { receivedBytes: 1000, endTime: 2000 }));
    expect(repo.get('a')?.state).toBe('completed');
    expect(repo.get('a')?.endTime).toBe(2000);
  });

  it('late progressing/paused events after completed are dropped', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dl1-'));
    dirs.push(dir);
    const repo = openRepo(dir);
    repo.upsert(item('a', 'completed', { receivedBytes: 1000, endTime: 2000 }));
    repo.upsert(item('a', 'progressing', { receivedBytes: 10 }));
    repo.upsert(item('a', 'paused', { receivedBytes: 10 }));
    expect(repo.get('a')?.state).toBe('completed');
    expect(repo.get('a')?.receivedBytes).toBe(1000);
    expect(repo.get('a')?.endTime).toBe(2000);
  });

  it('late progressing after cancelled is dropped; cancelled→completed allowed (terminal→terminal)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dl2-'));
    dirs.push(dir);
    const repo = openRepo(dir);
    repo.upsert(item('a', 'cancelled', { receivedBytes: 300, endTime: 1500 }));
    repo.upsert(item('a', 'progressing', { receivedBytes: 400 }));
    expect(repo.get('a')?.state).toBe('cancelled');
    expect(repo.get('a')?.receivedBytes).toBe(300);
    repo.upsert(item('a', 'completed', { receivedBytes: 1000, endTime: 2500 }));
    expect(repo.get('a')?.state).toBe('completed');
    expect(repo.get('a')?.receivedBytes).toBe(1000);
  });

  it('interrupted absorbs late paused but a fresh upsert with new id is unaffected', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dl3-'));
    dirs.push(dir);
    const repo = openRepo(dir);
    repo.upsert(item('a', 'interrupted', { receivedBytes: 50, endTime: 1100 }));
    repo.upsert(item('a', 'paused', { receivedBytes: 60 }));
    expect(repo.get('a')?.state).toBe('interrupted');
    repo.upsert(item('b', 'progressing', { receivedBytes: 1 }));
    expect(repo.get('b')?.state).toBe('progressing');
  });

  it('state survives a restart; terminal absorption still holds after reopen', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dl4-'));
    dirs.push(dir);
    let repo = openRepo(dir);
    repo.upsert(item('a', 'cancelled', { receivedBytes: 300, endTime: 1500 }));
    db!.close();
    repo = openRepo(dir);
    expect(repo.get('a')?.state).toBe('cancelled');
    repo.upsert(item('a', 'progressing', { receivedBytes: 999 }));
    expect(repo.get('a')?.state).toBe('cancelled');
    expect(repo.get('a')?.receivedBytes).toBe(300);
  });
});
