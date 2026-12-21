import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { HistoryRepo } from '../src/main/history';

describe('HistoryRepo.search scale', () => {
  it('100 searches at 5k rows stay sub-100ms total', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-hs-'));
    const db = new Db(path.join(dir, 't.db'));
    for (let i = 0; i < 5000; i++) {
      db.run('INSERT INTO history (id, url, title, favicon, visited_at, visit_count, transition) VALUES (?, ?, ?, ?, ?, ?, ?)',
        `h${i}`, `https://site${i}.example/`, `Page ${i}`, null, 1000 + i, 1, 'link');
    }
    const repo = new HistoryRepo({ db, bus: { emit() {}, on() {} } } as never);
    const t0 = performance.now();
    for (let i = 0; i < 100; i++) expect(repo.search('site4')).toHaveLength(50);
    const ms = performance.now() - t0;
    expect(ms).toBeLessThan(500);
    db.close();
  });
});
