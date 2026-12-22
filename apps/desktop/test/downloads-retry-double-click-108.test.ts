import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Real-app probe (variation 108): two back-to-back retries of a cancelled download
// started two downloads ("big.bin" + "big (1).bin", 3 server requests) and left the
// old cancelled row next to both new rows.
const downloadURL = vi.fn();
vi.mock('electron', () => ({
  session: { fromPartition: () => ({ downloadURL }) },
  shell: { openPath: async () => '', showItemInFolder: () => undefined },
  app: { getPath: () => os.tmpdir() },
}));

const { Db } = await import('../src/main/db');
const { DownloadsRepo } = await import('../src/main/downloads');
const { DownloadManager } = await import('../src/main/downloads-manager');

const cleanups: (() => void)[] = [];
afterEach(() => { for (const c of cleanups.splice(0)) c(); downloadURL.mockReset(); });

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dl-retry-'));
  const db = new Db(path.join(dir, 'test.db'));
  cleanups.push(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const repo = new DownloadsRepo({ db } as never);
  const broadcasts: string[] = [];
  const manager = new DownloadManager({ downloads: repo, windows: { broadcast: (ch: string) => broadcasts.push(ch) } } as never);
  repo.upsert({ id: 'old', url: 'https://ex.example/big.bin', filename: 'big.bin', savePath: '/tmp/big.bin', totalBytes: 100, receivedBytes: 0, state: 'cancelled', paused: false, startTime: 1, endTime: 2, mimeType: '', danger: false });
  return { repo, manager, broadcasts };
}

describe('download retry sequence', () => {
  it('a double retry starts exactly one download', async () => {
    const { manager } = setup();
    await Promise.all([manager.retry('old'), manager.retry('old')]);
    expect(downloadURL).toHaveBeenCalledTimes(1);
    expect(downloadURL).toHaveBeenCalledWith('https://ex.example/big.bin');
  });
  it('the retried row is replaced by the new download, so a later retry is a no-op', async () => {
    const { repo, manager, broadcasts } = setup();
    await manager.retry('old');
    expect(repo.get('old')).toBeFalsy();
    expect(broadcasts.length).toBeGreaterThan(0);
    await manager.retry('old');
    expect(downloadURL).toHaveBeenCalledTimes(1);
  });
  it('a failed retry keeps the row so the user can try again', async () => {
    const { repo, manager } = setup();
    downloadURL.mockImplementationOnce(() => { throw new Error('session gone'); });
    await manager.retry('old');
    expect(repo.get('old')?.state).toBe('cancelled');
    await manager.retry('old');
    expect(downloadURL).toHaveBeenCalledTimes(2);
  });
});
