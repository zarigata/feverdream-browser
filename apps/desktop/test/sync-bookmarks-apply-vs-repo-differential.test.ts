import { describe, it, expect, vi, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

vi.mock('electron', () => ({ app: { getPath: () => os.tmpdir() }, dialog: {}, BrowserWindow: class {}, safeStorage: { isEncryptionAvailable: () => false }, net: {}, shell: {} }));
vi.mock('../src/main/logger', () => ({ log: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
const { SyncServiceImpl } = await import('../src/main/sync');
const { BookmarksRepo } = await import('../src/main/bookmarks');
const { Db } = await import('../src/main/db');

const cleanup: (() => void)[] = [];
afterEach(() => { for (const f of cleanup.splice(0)) f(); });

function mulberry32(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function db() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sbm-'));
  const d = new Db(path.join(dir, 'p.db'));
  cleanup.push(() => { try { d.close(); } catch { /* closed */ } fs.rmSync(dir, { recursive: true, force: true }); });
  return d;
}

type P = { url: string; title: string; order: unknown; folder: string | null };
const ORDERS: unknown[] = [0, 1, 2, 7, NaN, Infinity, -Infinity, -3, 2.5, '4', null, undefined];
const URLS = ['https://a.example/', 'HTTPS://A.EXAMPLE:443/', 'https://b.example/x?q=1', 'javascript:alert(1)', 'data:text/html,hi', ' https://c.example/ ', 'https://d.example/'];

function applyViaSync(d: InstanceType<typeof Db>, payloads: P[], now: number) {
  const s = Object.create(SyncServiceImpl.prototype) as Record<string, unknown>;
  Object.assign(s, { ctx: { db: d }, cache: new Map() });
  const byId = new Map(payloads.map((p, i) => [`r${i}`, p]));
  const vault = { openForSync: (_c: string, id: string) => byId.get(id) ?? null };
  const records = payloads.map((_, i) => ({ recordId: `r${i}`, deleted: false, version: 1, updatedAt: now + i, ciphertext: `c${i}` }));
  (s.applyMergedBookmarks as (v: unknown, r: unknown[], b: Map<string, unknown>) => boolean).call(s, vault, records, new Map());
}

const view = (d: InstanceType<typeof Db>) => new BookmarksRepo({ db: d } as never).list();

describe('sync applyMergedBookmarks vs BookmarksRepo.replaceAll on identical remote payloads (seed 57)', () => {
  it('seeded payload sets: same safe URLs, canonical keys, finite non-negative orders, no unsafe schemes', () => {
    const rnd = mulberry32(57);
    for (let round = 0; round < 40; round++) {
      const n = 1 + Math.floor(rnd() * 5);
      const payloads: P[] = Array.from({ length: n }, (_, i) => ({
        url: URLS[Math.floor(rnd() * URLS.length)], title: `t${round}-${i}`, order: ORDERS[Math.floor(rnd() * ORDERS.length)], folder: rnd() < 0.3 ? 'F' : null,
      }));
      const now = 1_800_000_000_000;
      const ds = db(); const dr = db();
      // Same pre-existing local bookmark (older) on both sides, canonical form.
      for (const d of [ds, dr]) new BookmarksRepo({ db: d } as never).add({ url: 'https://a.example/', title: 'local' });
      for (const d of [ds, dr]) d.run('UPDATE bookmarks SET updated_at = 1');
      applyViaSync(ds, payloads, now);
      const repo = new BookmarksRepo({ db: dr } as never);
      repo.replaceAll([...repo.list(), ...payloads.map((p, i) => ({ id: `r${i}`, url: p.url, title: p.title, favicon: null, folder: p.folder, order: p.order as number, createdAt: now, updatedAt: now + i }))]);
      const ctx = `round ${round} ${JSON.stringify(payloads.map((p) => [p.url, String(p.order)]))}`;
      const sv = view(ds);
      for (const b of sv) {
        expect(/^(javascript|data|vbscript|file):/i.test(b.url.trim()), `${ctx} unsafe stored ${b.url}`).toBe(false);
        expect(Number.isFinite(b.order) && b.order >= 0 && Number.isInteger(b.order), `${ctx} order ${b.order}`).toBe(true);
      }
      const keys = (l: { url: string }[]) => l.map((b) => b.url.trim().toLowerCase().replace(':443/', '/')).sort();
      expect(new Set(keys(sv)).size, `${ctx} duplicate canonical urls`).toBe(sv.length);
      expect(keys(sv), ctx).toEqual(keys(view(dr)));
    }
  });
});
