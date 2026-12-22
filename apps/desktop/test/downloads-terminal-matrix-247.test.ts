import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { DownloadsRepo } from '../src/main/downloads';
import type { DownloadItem } from '../src/shared/types';

let db: Db;
const setup = () => {
  db = new Db(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dl247-')), 't.db'));
  db.run(`CREATE TABLE IF NOT EXISTS downloads (
    id TEXT PRIMARY KEY, url TEXT, filename TEXT, save_path TEXT,
    total_bytes INTEGER, received_bytes INTEGER, state TEXT, paused INTEGER,
    start_time INTEGER, end_time INTEGER, mime_type TEXT, danger INTEGER)`);
};
const mk = () => new DownloadsRepo({ db } as any);
const item = (state: DownloadItem['state'], receivedBytes = 0): DownloadItem => ({
  id: 'd1', url: 'https://x.example/f', filename: 'f', savePath: '/tmp/f',
  totalBytes: 10, receivedBytes, state, paused: state === 'paused', startTime: 1000, mimeType: 'application/octet-stream',
});

beforeEach(setup);
afterEach(() => db.close());

const TERMINAL: DownloadItem['state'][] = ['completed', 'cancelled', 'interrupted'];
const NON_TERMINAL: DownloadItem['state'][] = ['progressing', 'paused'];

describe('DownloadsRepo terminal absorption 247', () => {
  it('terminal absorbs late progressing/paused, always', () => {
    for (const t of TERMINAL) {
      for (const late of NON_TERMINAL) {
        teardownReinit();
        const repo = mk();
        repo.upsert(item(t, 10));
        repo.upsert(item(late, 5));
        expect(repo.get('d1')?.state, `${t} -> ${late}`).toBe(t);
        expect(repo.get('d1')?.receivedBytes).toBe(10);
      }
    }
  });

  it('terminal → terminal allowed (reconcile)', () => {
    for (const a of TERMINAL) for (const b of TERMINAL) {
      teardownReinit();
      const repo = mk();
      repo.upsert(item(a, 1));
      repo.upsert(item(b, 2));
      expect(repo.get('d1')?.state, `${a} -> ${b}`).toBe(b);
    }
  });

  it('non-terminal transitions freely', () => {
    const repo = mk();
    repo.upsert(item('progressing', 1));
    repo.upsert(item('paused', 2));
    expect(repo.get('d1')?.state).toBe('paused');
    repo.upsert(item('progressing', 3));
    expect(repo.get('d1')?.state).toBe('progressing');
    repo.upsert(item('completed', 10));
    expect(repo.get('d1')?.state).toBe('completed');
  });

  it('clear(keepActive=true) removes only terminal; clear(false) removes all', () => {
    const repo = mk();
    repo.upsert({ ...item('progressing'), id: 'p1' });
    repo.upsert({ ...item('paused'), id: 'p2' });
    repo.upsert({ ...item('completed'), id: 'c1' });
    repo.upsert({ ...item('cancelled'), id: 'c2' });
    repo.upsert({ ...item('interrupted'), id: 'c3' });
    repo.clear();
    expect(repo.list().map((r) => r.id).sort()).toEqual(['p1', 'p2']);
    repo.clear(false);
    expect(repo.list()).toHaveLength(0);
  });

  it('upsert defaults: missing bytes/mime become 0 / empty', () => {
    const repo = mk();
    const bare: any = { id: 'd9', url: 'u', filename: 'f', savePath: '/tmp/f', state: 'progressing', startTime: 1 };
    repo.upsert(bare);
    const got = repo.get('d9');
    expect(got?.totalBytes).toBe(0);
    expect(got?.receivedBytes).toBe(0);
    expect(got?.mimeType).toBe('');
  });
});

function teardownReinit() {
  db.close();
  setup();
}
