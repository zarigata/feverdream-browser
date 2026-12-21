import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { DownloadsRepo } from '../src/main/downloads';
import type { DownloadItem } from '../src/shared/types';

function make() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dls-'));
  const db = new Db(path.join(dir, 't.db'));
  return { db, repo: new DownloadsRepo({ db, bus: { emit() {}, on() {} } } as never) };
}
function item(state: DownloadItem['state'], receivedBytes: number, paused = false): DownloadItem {
  return { id: 'd1', url: 'https://x.example/f.zip', filename: 'f.zip', savePath: '/tmp/f.zip', totalBytes: 100, receivedBytes, state, paused, startTime: 1000, endTime: undefined, mimeType: '', danger: false };
}

describe('DownloadsRepo pause/resume/cancel sequence', () => {
  it('progressing → paused → progressing → cancelled, late progress absorbed', () => {
    const { db, repo } = make();
    repo.upsert(item('progressing', 10));
    expect(repo.list()[0]!.state).toBe('progressing');
    repo.upsert(item('paused', 40, true));
    expect(repo.list()[0]!.state).toBe('paused');
    expect(repo.list()[0]!.paused).toBe(true);
    repo.upsert(item('progressing', 60));
    expect(repo.list()[0]!.state).toBe('progressing');
    expect(repo.list()[0]!.receivedBytes).toBe(60);
    repo.upsert(item('cancelled', 60));
    expect(repo.list()[0]!.state).toBe('cancelled');
    repo.upsert(item('progressing', 99)); // stale late event
    expect(repo.list()[0]!.state).toBe('cancelled');
    expect(repo.list()[0]!.receivedBytes).toBe(60);
    db.close();
  });
  it('repeated pause is idempotent', () => {
    const { db, repo } = make();
    repo.upsert(item('paused', 30, true));
    repo.upsert(item('paused', 30, true));
    expect(repo.list()).toHaveLength(1);
    expect(repo.list()[0]!.state).toBe('paused');
    db.close();
  });
});
