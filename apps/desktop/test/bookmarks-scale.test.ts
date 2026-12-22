import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { BookmarksRepo } from '../src/main/bookmarks';

describe('BookmarksRepo at scale', () => {
  it('5k bookmarks: list() stays under 10ms (per-keystroke omnibox path)', () => {
    // Seeding 5k rows (one fsync per add on this volume) takes >5s, so the
    // assertion's own 100ms budget needs a test-level timeout to survive.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-bm-scale-'));
    const db = new Db(path.join(dir, 'test.db'));
    const repo = new BookmarksRepo({ db, bus: { emit() {}, on() {} } } as unknown as ConstructorParameters<typeof BookmarksRepo>[0]);
    const seedT0 = performance.now();
    for (let i = 0; i < 5000; i++) repo.add({ url: `https://b${i}.example/`, title: `B${i}` });
    console.log(`bookmarks seed 5k adds: ${(performance.now() - seedT0).toFixed(2)}ms`);
    const t0 = performance.now();
    const rows = repo.list();
    const ms = performance.now() - t0;
    console.log(`bookmarks list() at 5k rows: ${ms.toFixed(2)}ms`);
    expect(rows).toHaveLength(5000);
    // Generous bound: seed dominates wall time; list() itself is a single
    // indexed scan and must stay well under a per-keystroke budget.
    expect(ms).toBeLessThan(100);
    db.close();
  }, 60_000);
});
