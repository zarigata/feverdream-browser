import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { HistoryRepo } from '../src/main/history';
import type { AppContext } from '../src/main/contracts';

const dirs: string[] = [];
const dbs: Db[] = [];
const T0 = 1_700_000_000_000;
const WINDOW = 60 * 60 * 1000; // DEDUPE_WINDOW_MS

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});

afterEach(() => {
  vi.useRealTimers();
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

function openRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-hist-dedupe-'));
  dirs.push(dir);
  const db = new Db(path.join(dir, 'test.db'));
  dbs.push(db);
  return new HistoryRepo({ db } as unknown as AppContext);
}

const URL = 'https://edge.example/p';

describe('HistoryRepo dedupe window boundaries (input -> state)', () => {
  it('WINDOW-1 and WINDOW exactly dedupe (single row, visitCount 2)', () => {
    for (const delta of [WINDOW - 1, WINDOW]) {
      const repo = openRepo();
      vi.setSystemTime(T0);
      repo.add({ url: URL, title: 'first' });
      vi.setSystemTime(T0 + delta);
      repo.add({ url: URL, title: 'second' });
      const rows = repo.all();
      expect(rows).toHaveLength(1);
      expect(rows[0]!.visitCount).toBe(2);
      expect(rows[0]!.visitedAt).toBe(T0 + delta);
      // Non-empty title overwrites; empty title would keep the previous one.
      expect(rows[0]!.title).toBe('second');
    }
  });

  it('WINDOW+1 inserts a second row (count resets to 1)', () => {
    const repo = openRepo();
    vi.setSystemTime(T0);
    repo.add({ url: URL, title: 'first' });
    vi.setSystemTime(T0 + WINDOW + 1);
    repo.add({ url: URL, title: 'second' });
    const rows = repo.all();
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.visitCount).sort((a, b) => a - b)).toEqual([1, 1]);
    expect(rows.map((r) => r.visitedAt).sort((a, b) => a - b)).toEqual([T0, T0 + WINDOW + 1]);
  });

  it('same-instant second visit (delta 0) dedupes', () => {
    const repo = openRepo();
    vi.setSystemTime(T0);
    repo.add({ url: URL, title: 'first' });
    repo.add({ url: URL, title: '' });
    const rows = repo.all();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.visitCount).toBe(2);
    // Empty incoming title keeps the previous title.
    expect(rows[0]!.title).toBe('first');
  });

  it('invalid / non-http(s) input is dropped with no state change', () => {
    const repo = openRepo();
    for (const bad of ['', '   ', 'not a url', 'javascript:alert(1)', 'data:text/html,hi', 'ftp://x.example/', 'file:///etc/passwd']) {
      repo.add({ url: bad, title: 'bad' });
    }
    expect(repo.all()).toHaveLength(0);
  });

  it('canonical-key variants dedupe within the window', () => {
    const repo = openRepo();
    vi.setSystemTime(T0);
    repo.add({ url: 'https://EXAMPLE.com:443/', title: 'first' });
    vi.setSystemTime(T0 + 1000);
    repo.add({ url: 'https://example.com/', title: 'second' });
    const rows = repo.all();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.visitCount).toBe(2);
  });
});
