import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { HistoryRepo } from '../src/main/history';
import type { AppContext } from '../src/main/contracts';

const WINDOW = 60 * 60 * 1000; // DEDUPE_WINDOW_MS
const dirs: string[] = [];
let db: Db | undefined;

function openRepo(dir: string) {
  db = new Db(path.join(dir, 'test.db'));
  const repo = new HistoryRepo({ db } as unknown as AppContext);
  return repo;
}

afterEach(() => {
  db?.close();
  db = undefined;
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

describe('history dedupe window: −1/0/+1 and restart persistence', () => {
  it('second visit within the window bumps count instead of inserting', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-hist-dd-'));
    dirs.push(dir);
    const repo = openRepo(dir);
    repo.add({ url: 'https://example.com/a', title: 'A' });
    repo.add({ url: 'HTTPS://EXAMPLE.COM/a', title: 'A2' }); // case variant, same key
    const rows = repo.all();
    expect(rows).toHaveLength(1);
    expect(rows[0].visitCount).toBe(2);
  });

  it('visit exactly at the window edge (+1ms inside) still dedupes', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-hist-dd2-'));
    dirs.push(dir);
    const repo = openRepo(dir);
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    repo.add({ url: 'https://example.com/a', title: 'A' });
    now.mockReturnValue(1_000_000 + WINDOW - 1); // −1ms before expiry
    repo.add({ url: 'https://example.com/a', title: 'A' });
    now.mockRestore();
    expect(repo.all()).toHaveLength(1);
    expect(repo.all()[0].visitCount).toBe(2);
  });

  it('visit at +1ms past the window inserts a new row', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-hist-dd3-'));
    dirs.push(dir);
    const repo = openRepo(dir);
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    repo.add({ url: 'https://example.com/a', title: 'A' });
    now.mockReturnValue(1_000_000 + WINDOW + 1); // +1ms past the window
    repo.add({ url: 'https://example.com/a', title: 'A' });
    now.mockRestore();
    expect(repo.all()).toHaveLength(2);
  });

  it('counts and titles survive a restart (fresh Db + repo)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-hist-dd4-'));
    dirs.push(dir);
    let repo = openRepo(dir);
    repo.add({ url: 'https://example.com/a', title: 'A' });
    repo.add({ url: 'https://example.com/a', title: 'A' });
    repo.updateTitle('https://example.com/a', 'Real Title');
    db!.close();
    repo = openRepo(dir); // restart
    const rows = repo.all();
    expect(rows).toHaveLength(1);
    expect(rows[0].visitCount).toBe(2);
    expect(rows[0].title).toBe('Real Title');
  });

  it('non-recordable URLs never insert, even across restart', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-hist-dd5-'));
    dirs.push(dir);
    const repo = openRepo(dir);
    repo.add({ url: 'feverdream://settings', title: 'Settings' });
    repo.add({ url: 'javascript:alert(1)', title: 'X' });
    repo.add({ url: 'not a url', title: 'Y' });
    repo.add({ url: '', title: 'Z' });
    expect(repo.all()).toEqual([]);
    db!.close();
    expect(openRepo(dir).all()).toEqual([]);
  });
});
