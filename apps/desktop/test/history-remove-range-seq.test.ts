import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { HistoryRepo } from '../src/main/history';
import type { AppContext } from '../src/main/contracts';

const dirs: string[] = [];
let db: Db | undefined;

function openRepo(dir: string) {
  db = new Db(path.join(dir, 'test.db'));
  return new HistoryRepo({ db } as unknown as AppContext);
}

function seed(repo: HistoryRepo, timestamps: number[]) {
  for (const ts of timestamps) {
    db!.run(
      'INSERT INTO history (id, url, title, favicon, visited_at, visit_count, transition) VALUES (?, ?, ?, NULL, ?, 1, ?)',
      `id-${ts}`, `https://example.com/${ts}`, `T${ts}`, ts, 'link',
    );
  }
}

afterEach(() => {
  db?.close();
  db = undefined;
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

describe('HistoryRepo.removeRange inclusive boundaries', () => {
  it('rows exactly at start and end are removed; start-1 and end+1 survive', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-hist-'));
    dirs.push(dir);
    const repo = openRepo(dir);
    seed(repo, [99, 100, 150, 200, 201]);
    const removed = repo.removeRange(100, 200);
    expect(removed).toBe(3);
    expect(repo.all().map((e) => e.visitedAt)).toEqual([201, 99]);
  });

  it('empty range (start === end) removes only rows at that instant', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-hist1-'));
    dirs.push(dir);
    const repo = openRepo(dir);
    seed(repo, [100, 101]);
    expect(repo.removeRange(100, 100)).toBe(1);
    expect(repo.all().map((e) => e.visitedAt)).toEqual([101]);
  });

  it('inverted range (start > end) removes nothing and reports 0', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-hist2-'));
    dirs.push(dir);
    const repo = openRepo(dir);
    seed(repo, [100, 150, 200]);
    expect(repo.removeRange(200, 100)).toBe(0);
    expect(repo.all()).toHaveLength(3);
  });

  it('range covering everything removes all; range covering nothing is a no-op', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-hist3-'));
    dirs.push(dir);
    const repo = openRepo(dir);
    seed(repo, [100, 200]);
    expect(repo.removeRange(0, 99)).toBe(0);
    expect(repo.removeRange(0, 1000)).toBe(2);
    expect(repo.all()).toEqual([]);
  });

  it('clearRangeInRange is an alias with identical inclusive semantics', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-hist4-'));
    dirs.push(dir);
    const repo = openRepo(dir);
    seed(repo, [99, 100, 200, 201]);
    expect(repo.clearRangeInRange(100, 200)).toBe(2);
    expect(repo.all().map((e) => e.visitedAt)).toEqual([201, 99]);
  });

  it('remove(id) deletes only that row; unknown id is a no-op', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-hist5-'));
    dirs.push(dir);
    const repo = openRepo(dir);
    seed(repo, [100, 200]);
    repo.remove('id-100');
    expect(repo.all().map((e) => e.visitedAt)).toEqual([200]);
    repo.remove('nonexistent');
    expect(repo.all()).toHaveLength(1);
  });

  it('removeRange persists across restart (rows stay deleted)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-hist6-'));
    dirs.push(dir);
    const repo = openRepo(dir);
    seed(repo, [100, 150, 200]);
    expect(repo.removeRange(100, 150)).toBe(2);
    db!.close();
    const restarted = openRepo(dir);
    expect(restarted.all().map((e) => e.visitedAt)).toEqual([200]);
  });
});
