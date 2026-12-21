import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { BookmarksRepo } from '../src/main/bookmarks';

describe('BookmarksRepo.findByUrl scale', () => {
  it('canonical fast-path lookups stay sub-millisecond at 5k rows', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-bmfscale-'));
    const db = new Db(path.join(dir, 't.db'));
    const repo = new BookmarksRepo({ db, bus: { emit() {}, on() {} } } as unknown as ConstructorParameters<typeof BookmarksRepo>[0]);
    for (let i = 0; i < 5000; i++) {
      db.run('INSERT INTO bookmarks (id, url, title, favicon, folder, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', `id${i}`, `https://site${i}.example/`, `S${i}`, null, null, i, i, i);
    }
    const t0 = performance.now();
    for (let i = 0; i < 5000; i++) expect(repo.findByUrl(`https://site${i}.example/`)).not.toBeNull();
    const fastMs = performance.now() - t0;
    // Generous bound: the guarantee is sub-linear lookups, not a hard 100ms
    // under full-suite load.
    expect(fastMs).toBeLessThan(1000);
    db.close();
  });
  it('legacy raw-form row is found by canonical lookup via the scan fallback', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-bmfscale2-'));
    const db = new Db(path.join(dir, 't.db'));
    db.run('INSERT INTO bookmarks (id, url, title, favicon, folder, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', 'legacy', 'HTTPS://LEGACY.EXAMPLE:443/', 'Legacy', null, null, 0, 1, 1);
    const repo = new BookmarksRepo({ db, bus: { emit() {}, on() {} } } as unknown as ConstructorParameters<typeof BookmarksRepo>[0]);
    expect(repo.findByUrl('https://legacy.example/')?.id).toBe('legacy');
    db.close();
  });
});
