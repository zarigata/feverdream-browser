import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
vi.mock('electron', () => ({ app: { getPath: () => os.tmpdir() }, dialog: {}, BrowserWindow: class {} }));
vi.mock('../src/main/logger', () => ({ log: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
const { BookmarksRepo } = await import('../src/main/bookmarks');
const { Db } = await import('../src/main/db');

function fixture(n: number, legacyEvery = 0) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-bmmiss-'));
  const db = new Db(path.join(dir, 'p.db'));
  db.tx(() => { for (let i = 0; i < n; i++) db.run('INSERT INTO bookmarks (id, url, title, favicon, folder, sort_order, created_at, updated_at) VALUES (?, ?, ?, NULL, NULL, ?, 0, 0)', `id${i}`, legacyEvery && i % legacyEvery === 0 ? `HTTPS://SITE${i}.EXAMPLE:443/p` : `https://site${i}.example/p`, `t${i}`, i); });
  return { repo: new BookmarksRepo({ db } as never), db, done: () => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}
const perMiss = (repo: InstanceType<typeof BookmarksRepo>) => {
  repo.findByUrl('https://warmup.example/');
  const t = performance.now(); for (let i = 0; i < 300; i++) repo.findByUrl(`https://absent${i}.example/`); return (performance.now() - t) / 300;
};

describe('findByUrl miss is index-only after one legacy canonicalization (variation 64)', () => {
  it('steady-state miss cost does not grow with bookmark count (1k vs 16k)', () => {
    const small = fixture(1000, 7); const big = fixture(16000, 7);
    const a = perMiss(small.repo); const b = perMiss(big.repo);
    expect(b, `1k=${a.toFixed(4)}ms 16k=${b.toFixed(4)}ms`).toBeLessThan(Math.max(a * 4, 0.05));
    expect(big.repo.findByUrl('https://site14.example/p')?.id, 'legacy row (i%7==0) found after migration').toBe('id14');
    expect(big.db.get<{ c: number }>("SELECT COUNT(*) AS c FROM bookmarks WHERE url GLOB 'HTTPS://*'")?.c).toBe(0);
    small.done(); big.done();
  });

  it('collision: two legacy forms of one URL keep both rows; canonical lookup still resolves; add() does not duplicate', () => {
    const f = fixture(0);
    f.db.run("INSERT INTO bookmarks (id, url, title, favicon, folder, sort_order, created_at, updated_at) VALUES ('L1', 'HTTPS://DUP.EXAMPLE:443/', 'a', NULL, NULL, 0, 0, 0)");
    f.db.run("INSERT INTO bookmarks (id, url, title, favicon, folder, sort_order, created_at, updated_at) VALUES ('L2', 'https://DUP.example/', 'b', NULL, NULL, 1, 0, 0)");
    const hit = f.repo.findByUrl('https://dup.example/');
    expect(['L1', 'L2']).toContain(hit?.id);
    f.repo.add({ url: 'https://dup.example/', title: 'c' });
    expect(f.repo.list().length).toBe(2);
    expect(f.repo.findByUrl('HTTPS://dup.example:443/')?.title).toBe('c');
    f.done();
  });
});
