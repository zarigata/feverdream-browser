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

afterEach(() => {
  db?.close();
  db = undefined;
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

type State = DownloadItem['state'];
function ev(state: State, received: number, endTime?: number): DownloadItem {
  return {
    id: 'd1', url: 'https://example.com/f.bin', filename: 'f.bin',
    savePath: '/dl/f.bin', totalBytes: 100, receivedBytes: received,
    state, paused: state === 'paused', startTime: 1000,
    mimeType: 'application/octet-stream',
    ...(endTime !== undefined ? { endTime } : {}),
  };
}

function permutations<T>(items: T[]): T[][] {
  if (items.length <= 1) return [items];
  return items.flatMap((item, i) =>
    permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest]),
  );
}

describe('DownloadsRepo upsert: terminal absorption is order-independent in effect', () => {
  it('any permutation containing a terminal event ends in a terminal state, never progressing/paused', () => {
    const base = [ev('progressing', 10), ev('paused', 20), ev('completed', 100, 2000)];
    for (const perm of permutations(base)) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dlperm-'));
      dirs.push(dir);
      const repo = openRepo(dir);
      for (const e of perm) repo.upsert(e);
      const final = repo.get('d1')!;
      expect(['completed', 'cancelled', 'interrupted']).toContain(final.state);
      db!.close();
      db = undefined;
    }
  });

  it('non-terminal permutations converge to the last written event', () => {
    const base = [ev('progressing', 10), ev('paused', 20), ev('progressing', 30)];
    for (const perm of permutations(base)) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dlperm2-'));
      dirs.push(dir);
      const repo = openRepo(dir);
      for (const e of perm) repo.upsert(e);
      const final = repo.get('d1')!;
      expect(final.state).toBe(perm[perm.length - 1].state);
      expect(final.receivedBytes).toBe(perm[perm.length - 1].receivedBytes);
      db!.close();
      db = undefined;
    }
  });

  it('terminal-to-terminal overwrites freely (restart reconcile)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dlperm3-'));
    dirs.push(dir);
    const repo = openRepo(dir);
    repo.upsert(ev('completed', 100, 2000));
    repo.upsert(ev('cancelled', 50, 3000));
    const final = repo.get('d1')!;
    expect(final.state).toBe('cancelled');
    expect(final.endTime).toBe(3000);
    expect(final.receivedBytes).toBe(50);
  });

  it('late non-terminal events after terminal are absorbed even across restart', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dlperm4-'));
    dirs.push(dir);
    const repo = openRepo(dir);
    repo.upsert(ev('progressing', 10));
    repo.upsert(ev('completed', 100, 2000));
    db!.close();
    const restarted = openRepo(dir);
    restarted.upsert(ev('progressing', 99));
    restarted.upsert(ev('paused', 99));
    const final = restarted.get('d1')!;
    expect(final.state).toBe('completed');
    expect(final.receivedBytes).toBe(100);
    expect(final.endTime).toBe(2000);
  });

  it('clear(keepActive) removes only terminal rows; clear(false) removes all', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dlperm5-'));
    dirs.push(dir);
    const repo = openRepo(dir);
    repo.upsert(ev('progressing', 10));
    repo.upsert({ ...ev('paused', 20), id: 'd2' });
    repo.upsert({ ...ev('completed', 100, 2000), id: 'd3' });
    repo.clear(true);
    expect(repo.list().map((i) => i.id).sort()).toEqual(['d1', 'd2']);
    repo.clear(false);
    expect(repo.list()).toEqual([]);
  });
});
