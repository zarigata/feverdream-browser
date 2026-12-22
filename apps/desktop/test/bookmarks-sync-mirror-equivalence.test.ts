import { describe, it, expect, vi, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

vi.mock('electron', () => ({ app: { getPath: () => os.tmpdir() }, dialog: {}, BrowserWindow: class {} }));
vi.mock('../src/main/logger', () => ({ log: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
const { BookmarksRepo } = await import('../src/main/bookmarks');
const { Db } = await import('../src/main/db');

const cleanup: (() => void)[] = [];
afterEach(() => { for (const f of cleanup.splice(0)) f(); });

function mulberry32(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function repo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-bm-'));
  const db = new Db(path.join(dir, 'p.db'));
  cleanup.push(() => { try { db.close(); } catch { /* closed */ } fs.rmSync(dir, { recursive: true, force: true }); });
  return new BookmarksRepo({ db } as never);
}

const essence = (r: InstanceType<typeof BookmarksRepo>) => r.list().map((b) => ({ id: b.id, url: b.url, title: b.title, folder: b.folder, order: b.order }));

const HOSTS = ['example.com', 'news.example.org', 'a.b.example.net', 'shop.example.co.uk'];
const variant = (rnd: () => number, host: string, p: string) => {
  const forms = [`https://${host}/${p}`, `HTTPS://${host.toUpperCase()}/${p}`, `https://${host}:443/${p}`, ` https://${host}/${p} `];
  return forms[Math.floor(rnd() * forms.length)];
};

describe('bookmarks: local ops vs sync-mirrored replica stay equivalent (seed 56)', () => {
  it('150 seeded ops; replica = replaceAll(local.list()) after each; replica reaches a fixpoint', () => {
    const rnd = mulberry32(56);
    const a = repo();
    const b = repo();
    const log: string[] = [];
    for (let step = 0; step < 150; step++) {
      const cur = a.list();
      const r = rnd();
      const host = HOSTS[Math.floor(rnd() * HOSTS.length)];
      const p = `p${Math.floor(rnd() * 6)}`;
      if (r < 0.35 || cur.length === 0) { const u = variant(rnd, host, p); log.push(`add ${u}`); a.add({ url: u, title: `T${step}`, folder: rnd() < 0.3 ? 'F' : undefined }); }
      else if (r < 0.5) { const x = cur[Math.floor(rnd() * cur.length)]; log.push(`rm ${x.url}`); a.remove(x.id); }
      else if (r < 0.65) { const x = cur[Math.floor(rnd() * cur.length)]; log.push(`title ${x.url}`); a.update(x.id, { title: `U${step}` }); }
      else if (r < 0.75) { const x = cur[Math.floor(rnd() * cur.length)]; log.push(`folder ${x.url}`); a.update(x.id, { folder: rnd() < 0.5 ? null : 'G' }); }
      else { const perm = cur.map((x) => x.id).sort(() => rnd() - 0.5); log.push('reorder'); a.reorder(perm); }
      b.replaceAll(a.list());
      const ctx = `step ${step} after ${log.slice(-2).join(' | ')}`;
      expect(essence(b), ctx).toEqual(essence(a));
      const urls = a.list().map((x) => x.url);
      expect(new Set(urls).size, `${ctx} unique urls`).toBe(urls.length);
      const before = essence(b);
      b.replaceAll(b.list());
      expect(essence(b), `${ctx} fixpoint`).toEqual(before);
    }
  });

  it('adding URL variants is equivalent to adding the canonical form once', () => {
    const rnd = mulberry32(5656);
    for (let round = 0; round < 20; round++) {
      const host = HOSTS[round % HOSTS.length];
      const x = repo();
      const y = repo();
      const n = 1 + Math.floor(rnd() * 4);
      for (let i = 0; i < n; i++) x.add({ url: variant(rnd, host, 'q'), title: 'same' });
      y.add({ url: `https://${host}/q`, title: 'same' });
      const strip = (r: InstanceType<typeof BookmarksRepo>) => r.list().map((b) => ({ url: b.url, title: b.title, folder: b.folder, order: b.order }));
      expect(strip(x), `round ${round}`).toEqual(strip(y));
    }
  });

  it('hostile order values in a sync payload do not abort the apply or corrupt ordering', () => {
    const a = repo();
    a.add({ url: 'https://keep.example/', title: 'keep' });
    const base = a.list()[0];
    const recs = [NaN, Infinity, -Infinity, -5, 2.7, '3', null, undefined].map((order, i) => ({ ...base, id: `h${i}`, url: `https://h${i}.example/`, title: `h${i}`, order: order as number }));
    expect(() => a.replaceAll([base, ...recs])).not.toThrow();
    const out = a.list();
    expect(out.map((b) => b.url)).toContain('https://keep.example/');
    expect(out.length).toBe(1 + recs.length);
    for (const b of out) expect(Number.isFinite(b.order), `${b.title} order=${b.order}`).toBe(true);
    a.add({ url: 'https://after.example/', title: 'after' });
    const last = a.list().at(-1)!;
    expect(last.title, 'new bookmark appends at the end').toBe('after');
  });
});
