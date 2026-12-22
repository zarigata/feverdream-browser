import { describe, it, expect, vi, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

vi.mock('electron', () => ({ app: { getPath: () => os.tmpdir() }, dialog: {}, BrowserWindow: class {}, safeStorage: { isEncryptionAvailable: () => false }, net: {}, shell: {} }));
vi.mock('../src/main/logger', () => ({ log: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
const { SyncServiceImpl } = await import('../src/main/sync');
const { log } = await import('../src/main/logger');
const { Db } = await import('../src/main/db');

const cleanup: (() => void)[] = [];
afterEach(() => { for (const f of cleanup.splice(0)) f(); vi.mocked(log.warn).mockClear(); });

function mulberry32(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function db() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sbs-'));
  const d = new Db(path.join(dir, 'p.db'));
  cleanup.push(() => { try { d.close(); } catch { /* closed */ } fs.rmSync(dir, { recursive: true, force: true }); });
  return d;
}

type Rec = { id: string; url: string; at: number };
function apply(d: InstanceType<typeof Db>, recs: Rec[]) {
  const s = Object.create(SyncServiceImpl.prototype) as Record<string, unknown>;
  Object.assign(s, { ctx: { db: d }, cache: new Map() });
  const byId = new Map(recs.map((r) => [r.id, { url: r.url, title: r.id, order: 0, folder: null }]));
  const vault = { openForSync: (_c: string, id: string) => byId.get(id) ?? null };
  const records = recs.map((r) => ({ recordId: r.id, deleted: false, version: 1, updatedAt: r.at, ciphertext: `c-${r.id}-${r.at}` }));
  (s.applyMergedBookmarks as (v: unknown, r: unknown[], b: Map<string, unknown>) => boolean).call(s, vault, records, new Map());
}
const state = (d: InstanceType<typeof Db>) =>
  Object.fromEntries(d.all<{ id: string; url: string }>('SELECT id, url FROM bookmarks ORDER BY id').map((r) => [r.id, r.url]));
const u = (n: number) => `https://u${n}.example/`;
function shuffle<T>(a: T[], rnd: () => number): T[] {
  const b = [...a];
  for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; }
  return b;
}

describe('sync bookmark apply: URL swap / rotation, repeated and out-of-order payloads (seeds 68, 6868, 686868)', () => {
  for (const seed of [68, 6868, 686868]) {
    it(`seed ${seed}: every remote record lands on its new URL, no row lost, apply is idempotent, stale replay is ignored`, () => {
      const rnd = mulberry32(seed);
      for (let round = 0; round < 25; round++) {
        const k = 2 + Math.floor(rnd() * 4);
        const d = db();
        for (let i = 0; i < k; i++) d.run('INSERT INTO bookmarks(id, url, title, sort_order, created_at, updated_at) VALUES(?, ?, ?, 0, 1, 10)', `b${i}`, u(i), `b${i}`);
        // Rotate URLs: b_i -> u_{i+1 mod k} (k = 2 is the plain swap).
        const newer = Array.from({ length: k }, (_, i) => ({ id: `b${i}`, url: u((i + 1) % k), at: 100 + i }));
        const expected = Object.fromEntries(newer.map((r) => [r.id, r.url]));
        const ctx = `seed ${seed} round ${round} k=${k}`;
        apply(d, shuffle(newer, rnd));
        expect(state(d), `${ctx} first apply`).toEqual(expected);
        apply(d, shuffle(newer, rnd));
        expect(state(d), `${ctx} repeated apply`).toEqual(expected);
        // Out-of-order: the pre-rotation records (older) arrive after the newer ones.
        const stale = Array.from({ length: k }, (_, i) => ({ id: `b${i}`, url: u(i), at: 10 }));
        apply(d, shuffle(stale, rnd));
        const after = state(d);
        expect(Object.keys(after).length, `${ctx} stale replay lost rows ${JSON.stringify(after)}`).toBe(k);
        expect(new Set(Object.values(after)).size, `${ctx} duplicate url`).toBe(k);
        expect(log.warn, `${ctx} apply logged an error`).not.toHaveBeenCalled();
      }
    });
  }
});
