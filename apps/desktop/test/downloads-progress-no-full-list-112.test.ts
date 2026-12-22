import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { DownloadsRepo } from '../src/main/downloads';
import type { DownloadItem } from '../src/shared/types';

// Real-app measurement (variation 112), 5000 history rows: one 1.5 MB download sent 15
// full-list downloadsChanged broadcasts (18.4 MB of IPC) because every progress upsert
// fired onChanged. Progress ticks only need onUpdated; the panel and page patch rows from it.
const cleanups: (() => void)[] = [];
afterEach(() => { for (const c of cleanups.splice(0)) c(); });

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dl-perf-'));
  const db = new Db(path.join(dir, 't.db'));
  cleanups.push(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const events = { changed: 0, updated: 0 };
  const repo = new DownloadsRepo({ db } as never, { onChanged: () => events.changed++, onUpdated: () => events.updated++ });
  return { repo, events };
}
const dl = (patch: Partial<DownloadItem>): DownloadItem => ({ id: 'a', url: 'https://ex.example/a', filename: 'a.bin', savePath: '/tmp/a.bin', totalBytes: 100, receivedBytes: 0, state: 'progressing', paused: false, startTime: 1, mimeType: '', ...patch });

describe('download progress upserts', () => {
  it('a download with 10 progress ticks fires the full-list event only for start, pause, resume and finish', () => {
    const { repo, events } = setup();
    repo.upsert(dl({}));
    for (let i = 1; i <= 10; i++) repo.upsert(dl({ receivedBytes: i * 5 }));
    repo.upsert(dl({ receivedBytes: 50, state: 'paused', paused: true }));
    repo.upsert(dl({ receivedBytes: 50 }));
    repo.upsert(dl({ receivedBytes: 100, state: 'completed', endTime: 2 }));
    expect(events.changed).toBe(4);
    expect(events.updated).toBe(14);
    expect(repo.get('a')).toMatchObject({ state: 'completed', receivedBytes: 100 });
  });
  it('remove and clear still fire the full-list event', () => {
    const { repo, events } = setup();
    repo.upsert(dl({ state: 'completed' }));
    repo.remove('a');
    repo.clear();
    expect(events.changed).toBe(3);
  });
});
