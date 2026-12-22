import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { DownloadsRepo } from '../src/main/downloads';
import type { DownloadItem } from '../src/shared/types';

function makeRepo(dbPath: string) {
  const db = new Db(dbPath);
  return new DownloadsRepo({ db } as unknown as ConstructorParameters<typeof DownloadsRepo>[0]);
}

function item(id: string, state: DownloadItem['state'], received = 0): DownloadItem {
  return { id, url: `https://example.com/${id}`, filename: `${id}.bin`, savePath: `/tmp/${id}.bin`, totalBytes: 100, receivedBytes: received, state, paused: state === 'paused', startTime: 1000, mimeType: 'application/octet-stream' };
}

describe('DownloadsRepo restart reconcile', () => {
  it('state persists across a new Db + repo instance', () => {
    const p = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dl-')), 't.db');
    const first = makeRepo(p);
    first.upsert(item('d1', 'progressing', 42));
    const reopened = makeRepo(p);
    expect(reopened.get('d1')!.receivedBytes).toBe(42);
    expect(reopened.list()).toHaveLength(1);
  });

  it('clear(true) keeps progressing/paused, drops terminal; clear(false) drops all', () => {
    const repo = makeRepo(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dl2-')), 't.db'));
    repo.upsert(item('a', 'progressing'));
    repo.upsert(item('b', 'paused'));
    repo.upsert(item('c', 'completed'));
    repo.upsert(item('d', 'cancelled'));
    repo.upsert(item('e', 'interrupted'));
    repo.clear(true);
    expect(repo.list().map((i) => i.id).sort()).toEqual(['a', 'b']);
    repo.clear(false);
    expect(repo.list()).toHaveLength(0);
  });

  it('terminal states absorb late progressing/paused after restart', () => {
    const p = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dl3-')), 't.db');
    makeRepo(p).upsert(item('done', 'completed', 100));
    const reopened = makeRepo(p);
    reopened.upsert(item('done', 'progressing', 50));
    expect(reopened.get('done')!.state).toBe('completed');
    expect(reopened.get('done')!.receivedBytes).toBe(100);
    reopened.upsert(item('done', 'interrupted', 100)); // terminal -> terminal allowed
    expect(reopened.get('done')!.state).toBe('interrupted');
  });

  it('corrupt row state surfaces verbatim (no coercion), endTime only when present', () => {
    const dbPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dl4-')), 't.db');
    const db = new Db(dbPath);
    db.run(`INSERT INTO downloads (id, url, filename, save_path, total_bytes, received_bytes, state, paused, start_time, end_time, mime_type, danger)
            VALUES ('x', 'https://e/', 'x', '/tmp/x', 1, 0, 'weird', 0, 5, NULL, '', 0)`);
    const repo = makeRepo(dbPath);
    expect(repo.get('x')!.state).toBe('weird' as never);
    expect('endTime' in repo.get('x')!).toBe(false);
  });
});
