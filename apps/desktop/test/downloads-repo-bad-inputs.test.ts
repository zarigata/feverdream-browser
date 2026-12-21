import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { DownloadsRepo } from '../src/main/downloads';
import type { DownloadItem } from '../src/shared/types';

function make() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dl-'));
  const db = new Db(path.join(dir, 't.db'));
  return { db, repo: new DownloadsRepo({ db, bus: { emit() {}, on() {} } } as never) };
}

function item(id: string, state: DownloadItem['state']): DownloadItem {
  return { id, url: 'https://x.example/f.zip', filename: 'f.zip', savePath: '/tmp/f.zip', totalBytes: 10, receivedBytes: 5, state, paused: false, startTime: 1000, endTime: undefined, mimeType: '', danger: false };
}

describe('DownloadsRepo bad/missing inputs', () => {
  it('remove of missing id is a safe no-op; list stays intact', () => {
    const { db, repo } = make();
    repo.upsert(item('d1', 'progressing'));
    repo.remove('missing');
    expect(repo.list()).toHaveLength(1);
    db.close();
  });
  it('terminal state absorbs stale progressing updates', () => {
    const { db, repo } = make();
    repo.upsert(item('d1', 'cancelled'));
    repo.upsert(item('d1', 'progressing'));
    expect(repo.list()[0]!.state).toBe('cancelled');
    db.close();
  });
  it('terminal→terminal transitions are allowed', () => {
    const { db, repo } = make();
    repo.upsert(item('d1', 'completed'));
    repo.upsert(item('d1', 'interrupted'));
    expect(repo.list()[0]!.state).toBe('interrupted');
    db.close();
  });
  it('clear(keepActive=true) preserves in-flight downloads', () => {
    const { db, repo } = make();
    repo.upsert(item('d1', 'progressing'));
    repo.upsert(item('d2', 'completed'));
    repo.upsert(item('d3', 'paused'));
    repo.clear(true);
    expect(repo.list().map((d) => d.id).sort()).toEqual(['d1', 'd3']);
    db.close();
  });
  it('clear(false) empties everything', () => {
    const { db, repo } = make();
    repo.upsert(item('d1', 'progressing'));
    repo.clear(false);
    expect(repo.list()).toHaveLength(0);
    db.close();
  });
});
