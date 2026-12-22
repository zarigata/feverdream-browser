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
  // Seed directly with distinct visited_at: HistoryRepo.add() dedupes
  // same-millisecond visits into one row, which would collapse the fixture.
  for (let i = 0; i < 5; i++) {
    db.run(
      'INSERT INTO history (id, url, title, favicon, visited_at, visit_count, transition) VALUES (?, ?, ?, NULL, ?, 1, ?)',
      `id-${i}`, `https://example.com/${i}`, `T${i}`, 1000 + i * 1000, 'link',
    );
  }
  return new HistoryRepo({ db } as unknown as AppContext);
}

afterEach(() => {
  db?.close();
  db = undefined;
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

describe('HistoryRepo boundCount boundaries (oracle = actual row set)', () => {
  it('limit 0 returns no rows (not all)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-hist-bc-'));
    dirs.push(dir);
    expect(openRepo(dir).recent({ limit: 0 })).toEqual([]);
  });

  it('limit 1 returns exactly the newest row', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-hist-bc1-'));
    dirs.push(dir);
    const rows = openRepo(dir).recent({ limit: 1 });
    expect(rows).toHaveLength(1);
    expect(rows[0].url).toBe('https://example.com/4');
  });

  it('fractional limit floors (2.9 -> 2)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-hist-bc2-'));
    dirs.push(dir);
    expect(openRepo(dir).recent({ limit: 2.9 })).toHaveLength(2);
  });

  it('negative limit clamps to 0', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-hist-bc3-'));
    dirs.push(dir);
    expect(openRepo(dir).recent({ limit: -1 })).toEqual([]);
  });

  it('NaN / Infinity / non-number fall back to the default (200 > 5 rows)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-hist-bc4-'));
    dirs.push(dir);
    const repo = openRepo(dir);
    expect(repo.recent({ limit: Number.NaN })).toHaveLength(5);
    expect(repo.recent({ limit: Infinity })).toHaveLength(5);
    expect(repo.recent({ limit: '3' as unknown as number })).toHaveLength(5);
  });

  it('offset at exactly the row count returns no rows; offset+1 too', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-hist-bc5-'));
    dirs.push(dir);
    const repo = openRepo(dir);
    expect(repo.recent({ limit: 10, offset: 5 })).toEqual([]);
    expect(repo.recent({ limit: 10, offset: 6 })).toEqual([]);
    expect(repo.recent({ limit: 2, offset: 4 })).toHaveLength(1);
  });

  it('huge limit does not throw (unbounded, but safe)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-hist-bc6-'));
    dirs.push(dir);
    expect(openRepo(dir).recent({ limit: 1e9 })).toHaveLength(5);
  });
});
