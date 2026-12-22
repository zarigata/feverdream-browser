import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { DownloadsRepo } from '../src/main/downloads';

// Real-app probe (variation 110), damaged rows in feverdream.db: the Downloads page showed
// no status for state "exploded", no name for an empty filename, "Invalid Date",
// "976.6 KB / 10 B", and -500/-1 byte counts reached the UI. The good row stayed intact.
vi.stubGlobal('window', { feverdream: {} });
// Variable path: tsconfig.json (main) can't resolve the renderer's @shared alias.
const fdPath = '../src/renderer/lib/fd';
const { formatDate } = (await import(/* @vite-ignore */ fdPath)) as { formatDate: (ts: number) => string };

const cleanups: (() => void)[] = [];
afterEach(() => { for (const c of cleanups.splice(0)) c(); });

function repoWith(rows: Array<[string, string, string, string, number, number, number | null, number | null]>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dl-bad-'));
  const db = new Db(path.join(dir, 'test.db'));
  cleanups.push(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  for (const [id, filename, savePath, state, rx, total, start, end] of rows) {
    db.run('INSERT INTO downloads (id,url,filename,save_path,total_bytes,received_bytes,state,paused,start_time,end_time,mime_type,danger) VALUES (?,?,?,?,?,?,?,0,?,?,\'\',0)', id, `https://ex.example/${id}`, filename, savePath, total, rx, state, start, end);
  }
  return new DownloadsRepo({ db } as never);
}

const T = 1_700_000_000_000;

describe('downloads rows damaged on disk', () => {
  it('normalizes state, name, byte counts and times; a good row is untouched', () => {
    const repo = repoWith([
      ['good', 'good.pdf', '/dl/good.pdf', 'completed', 100, 100, T, T + 1],
      ['unk', 'u.bin', '/dl/u.bin', 'exploded', 10, 100, T, T],
      ['noname', '  ', '/dl/report.pdf', 'completed', 5, 5, T, T],
      ['nothing', '', '', 'completed', 5, 5, T, T],
      ['neg', 'n.bin', '/dl/n.bin', 'interrupted', -500, -1, T, T],
      ['over', 'o.bin', '/dl/o.bin', 'completed', 999999, 10, T, T],
      ['time', 't.bin', '/dl/t.bin', 'cancelled', 0, 0, 8.64e15 + 1, T + 5],
      ['time2', 't2.bin', '/dl/t2.bin', 'cancelled', 0, 0, -5, -7],
    ]);
    const by = Object.fromEntries(repo.list().map((d) => [d.id, d]));
    expect(by.good).toMatchObject({ filename: 'good.pdf', state: 'completed', receivedBytes: 100, totalBytes: 100, startTime: T, endTime: T + 1 });
    expect(by.unk.state).toBe('interrupted');
    expect(by.noname.filename).toBe('report.pdf');
    expect(by.nothing.filename).toBe('download');
    expect(by.neg).toMatchObject({ receivedBytes: 0, totalBytes: 0 });
    expect(by.over).toMatchObject({ receivedBytes: 999999, totalBytes: 0 });
    expect(by.time).toMatchObject({ startTime: T + 5, endTime: T + 5 });
    expect(by.time2.startTime).toBe(0);
    expect(by.time2.endTime).toBeUndefined();
    expect(repo.get('unk')?.state).toBe('interrupted');
  });
  it('formatDate never renders "Invalid Date"', () => {
    for (const ts of [0, -5, NaN, 8.64e15 + 1]) expect(formatDate(ts)).toBe('—');
    expect(formatDate(T)).not.toBe('—');
  });
});
