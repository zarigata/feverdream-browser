import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
vi.mock('electron', () => ({ app: { getPath: () => os.tmpdir() }, dialog: {}, BrowserWindow: class {} }));
vi.mock('../src/main/logger', () => ({ log: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
const { BookmarksRepo, bookmarkKey } = await import('../src/main/bookmarks');
const { Db } = await import('../src/main/db');

function mulberry32(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const HOSTS = ['a', 'b', 'c', 'd'];
const forms = (h: string) => [`https://${h}.example/`, `HTTPS://${h.toUpperCase()}.EXAMPLE:443/`, `https://${h.toUpperCase()}.example/`];

describe('findByUrl vs exhaustive-scan oracle after edits to collided legacy rows (seed 65)', () => {
  for (const seed of [65, 6565, 656565]) {
    it(`seed ${seed}`, () => {
      const rnd = mulberry32(seed);
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-bmstale-'));
      const db = new Db(path.join(dir, 'p.db'));
      let n = 0;
      // Precondition: every host stored in 2-3 legacy/raw forms (collisions on canonicalization).
      for (const h of HOSTS) for (const u of forms(h)) if (rnd() < 0.8) db.run('INSERT INTO bookmarks (id, url, title, favicon, folder, sort_order, created_at, updated_at) VALUES (?, ?, ?, NULL, NULL, ?, 0, 0)', `r${n}`, u, `t${n}`, n++);
      const repo = new BookmarksRepo({ db } as never);
      repo.findByUrl('https://warm.example/'); // builds the legacy index
      const log: string[] = [];
      for (let step = 0; step < 60; step++) {
        const list = repo.list();
        const r = rnd();
        const h = HOSTS[Math.floor(rnd() * HOSTS.length)];
        if (r < 0.3 && list.length) { const x = list[Math.floor(rnd() * list.length)]; const to = `https://moved${step}.example/`; log.push(`update ${x.id}->${to}`); repo.update(x.id, { url: to }); }
        else if (r < 0.5 && list.length) { const x = list[Math.floor(rnd() * list.length)]; log.push(`remove ${x.id}`); repo.remove(x.id); }
        else if (r < 0.65) { const keep = list.filter(() => rnd() < 0.7).map((b) => (rnd() < 0.3 ? { ...b, url: `https://synced${step}.example/` } : b)); log.push(`replaceAll ${keep.length}`); repo.replaceAll(keep); }
        else { const u = forms(h)[Math.floor(rnd() * 3)]; log.push(`add ${u}`); repo.add({ url: u, title: `s${step}` }); }
        for (const hh of [...HOSTS, 'moved1', 'synced2']) {
          const q = `https://${hh}.example/`;
          const key = bookmarkKey(q);
          const got = repo.findByUrl(q);
          const ctx = `step ${step} q=${q} after ${log.slice(-2).join(' | ')}`;
          if (got) expect(bookmarkKey(got.url), `${ctx}: returned a bookmark for another URL (${got.url})`).toBe(key);
          const oracle = repo.list().some((b) => bookmarkKey(b.url) === key);
          expect(!!got, `${ctx}: found=${!!got} oracle=${oracle}`).toBe(oracle);
        }
      }
      db.close(); fs.rmSync(dir, { recursive: true, force: true });
    });
  }
  it('replaceAll: two bookmarks swapping URLs, and a payload URL held by a local row with another id', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-bmswap-'));
    const db = new Db(path.join(dir, 'p.db'));
    const repo = new BookmarksRepo({ db } as never);
    const x = repo.add({ url: 'https://one.example/', title: 'X' });
    const y = repo.add({ url: 'https://two.example/', title: 'Y' });
    repo.add({ url: 'https://three.example/', title: 'local' });
    expect(() => repo.replaceAll([{ ...x, url: 'https://two.example/' }, { ...y, url: 'https://one.example/' }, { ...x, id: 'remote-3', url: 'https://three.example/', title: 'remote' }])).not.toThrow();
    const got = Object.fromEntries(repo.list().map((b) => [b.url, `${b.id === x.id ? 'X' : b.id === y.id ? 'Y' : b.id}:${b.title}`]));
    expect(got).toEqual({ 'https://two.example/': 'X:X', 'https://one.example/': 'Y:Y', 'https://three.example/': 'remote-3:remote' });
    expect(repo.findByUrl('https://three.example/')?.id).toBe('remote-3');
    db.close(); fs.rmSync(dir, { recursive: true, force: true });
  });
  it('replaceAll leaves only canonical rows, so the next miss does not rescan the table', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-bmscan-'));
    const db = new Db(path.join(dir, 'p.db'));
    const repo = new BookmarksRepo({ db } as never);
    db.run("INSERT INTO bookmarks (id, url, title, sort_order, created_at, updated_at) VALUES ('legacy', 'HTTPS://LEG.EXAMPLE:443/', 'L', 0, 1, 1)");
    const proto = BookmarksRepo.prototype as unknown as { canonicalizeLegacyRows: () => Map<string, string> };
    let scans = 0;
    const real = proto.canonicalizeLegacyRows;
    (repo as unknown as { canonicalizeLegacyRows: () => Map<string, string> }).canonicalizeLegacyRows = function (this: unknown) { scans++; return real.call(this); };
    repo.replaceAll([...repo.list(), { id: 'n1', url: 'HTTPS://NEW.EXAMPLE/x', title: 'N', favicon: null, folder: null, order: 1, createdAt: 1, updatedAt: 1 }]);
    expect(repo.findByUrl('https://missing.example/')).toBeNull();
    expect(repo.findByUrl('https://leg.example/')?.id).toBe('legacy');
    expect(repo.findByUrl('https://new.example/x')?.id).toBe('n1');
    expect(scans).toBe(0);
    db.close(); fs.rmSync(dir, { recursive: true, force: true });
  });
});

