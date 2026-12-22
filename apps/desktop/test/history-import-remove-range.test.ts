import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { HistoryRepo } from '../src/main/history';
import type { AppContext } from '../src/main/contracts';

const dirs: string[] = [];
const dbs: Db[] = [];

function openRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-hir-'));
  dirs.push(dir);
  const db = new Db(path.join(dir, 'test.db'));
  dbs.push(db);
  return new HistoryRepo({ db } as unknown as AppContext);
}

afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

describe('HistoryRepo import timestamps and removeRange boundaries', () => {
  it('applyImportedTimestamp sets visitedAt and clamps visitCount to >= 1, floored', () => {
    const repo = openRepo();
    repo.add({ url: 'https://a.example/', title: 'A' });
    repo.applyImportedTimestamp('https://a.example/', 1000, 0);
    expect(repo.all()[0]!.visitedAt).toBe(1000);
    expect(repo.all()[0]!.visitCount).toBe(1); // 0 clamped to 1
    repo.applyImportedTimestamp('https://a.example/', 2000, -5);
    expect(repo.all()[0]!.visitCount).toBe(1);
    repo.applyImportedTimestamp('https://a.example/', 3000, 3.9);
    expect(repo.all()[0]!.visitCount).toBe(3); // floored
    expect(repo.all()[0]!.visitedAt).toBe(3000);
  });

  it('applyImportedTimestamp on unknown URL is a no-op', () => {
    const repo = openRepo();
    repo.add({ url: 'https://a.example/', title: 'A' });
    repo.applyImportedTimestamp('https://missing.example/', 1000, 9);
    expect(repo.all()).toHaveLength(1);
    expect(repo.all()[0]!.visitCount).toBe(1);
  });

  it('removeRange is inclusive on both ends', () => {
    const repo = openRepo();
    for (const [url, ts] of [['https://a.example/', 1000], ['https://b.example/', 2000], ['https://c.example/', 3000], ['https://d.example/', 4000]] as const) {
      repo.add({ url, title: url });
      repo.applyImportedTimestamp(url, ts, 1);
    }
    expect(repo.removeRange(2000, 3000)).toBe(2); // both endpoints included
    expect(repo.all().map((r) => r.visitedAt).sort((x, y) => x - y)).toEqual([1000, 4000]);
    expect(repo.removeRange(2001, 2999)).toBe(0); // interior-only range, nothing left there
    expect(repo.removeRange(1000, 1000)).toBe(1); // single-point range
    expect(repo.removeRange(5000, 1000)).toBe(0); // inverted range removes nothing
  });

  it('removeRange with start-1/end+1 probes confirm inclusivity', () => {
    const repo = openRepo();
    for (const [url, ts] of [['https://a.example/', 1000], ['https://b.example/', 2000], ['https://c.example/', 3000]] as const) {
      repo.add({ url, title: url });
      repo.applyImportedTimestamp(url, ts, 1);
    }
    expect(repo.removeRange(999, 1999)).toBe(1); // start-1..2000-1: only 1000
    expect(repo.removeRange(2001, 3001)).toBe(1); // 2000+1..3000+1: only 3000
  });
});
