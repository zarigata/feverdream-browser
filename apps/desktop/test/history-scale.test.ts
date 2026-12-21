import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { HistoryRepo } from '../src/main/history';

describe('HistoryRepo at scale', () => {
  it('50k rows: recent({limit:200}) (omnibox seed) stays under 10ms', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-histscale-'));
    const db = new Db(path.join(dir, 'test.db'));
    const repo = new HistoryRepo({ db, bus: { emit() {}, on() {} } } as unknown as ConstructorParameters<typeof HistoryRepo>[0]);
    const now = Date.now();
    db.tx(() => {
      for (let i = 0; i < 50_000; i++) {
        db.run('INSERT INTO history (id, url, title, favicon, visited_at, visit_count, transition) VALUES (?, ?, ?, ?, ?, ?, ?)', `id${i}`, `https://h${i}.example/`, `Title ${i}`, null, now - i, 1, 'link');
      }
    });
    const t0 = performance.now();
    const rows = repo.recent({ limit: 200 });
    const ms = performance.now() - t0;
    console.log(`recent(200) at 50k rows: ${ms.toFixed(2)}ms`);
    expect(rows).toHaveLength(200);
    expect(rows[0].url).toBe('https://h0.example/');
    expect(ms).toBeLessThan(10);
    db.close();
  });
});
