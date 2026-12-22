import { describe, it, expect, vi, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

vi.mock('../src/main/logger', () => ({ log: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
const { Db, integrityMarkerPath } = await import('../src/main/db');

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

function mulberry32(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function populated() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-qc-'));
  dirs.push(dir);
  const p = path.join(dir, 'feverdream.db');
  const db = new Db(p);
  db.tx(() => {
    for (let i = 0; i < 3000; i++) db.run('INSERT INTO bookmarks (id, url, title, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 1)', `id${i}`, `https://s${i}.example/`, `t${i} ${'x'.repeat(40)}`, i);
  });
  db.close();
  return p;
}

describe('valid header + damaged pages: flagged on first failing query, quarantined on next start (variations 78/80)', () => {
  for (const seed of [78, 7878, 787878]) {
    it(`seed ${seed}: garbage second half -> marker -> next open quarantines, keeps the file, fresh DB works`, () => {
      const p = populated();
      const buf = fs.readFileSync(p);
      const rnd = mulberry32(seed);
      for (let i = Math.floor(buf.length / 2); i < buf.length; i++) buf[i] = Math.floor(rnd() * 256);
      fs.writeFileSync(p, buf);
      const marker = integrityMarkerPath(p);
      const s1 = new Db(p);
      expect(s1.quarantinedBackup, 'no full check on a normal boot').toBeNull();
      expect(() => s1.all('SELECT * FROM bookmarks ORDER BY sort_order')).toThrow(/malformed/);
      expect(fs.existsSync(marker), 'corruption flagged for next start').toBe(true);
      s1.close();
      const s2 = new Db(p);
      expect(s2.quarantinedBackup, 'quarantined on next start').toMatch(/\.corrupt-\d+-\d+$/);
      expect(fs.existsSync(s2.quarantinedBackup!)).toBe(true);
      expect(fs.existsSync(marker), 'marker cleared').toBe(false);
      expect(s2.get<{ n: number }>('SELECT COUNT(*) AS n FROM bookmarks')?.n).toBe(0);
      s2.run("INSERT INTO meta (key, value) VALUES ('probe', '1')");
      s2.close();
      expect(new Db(p).quarantinedBackup, 'third start is normal').toBeNull();
    });
  }

  it('a healthy populated database is never flagged or quarantined (5 reopens); a stale marker is cleared after a passing check', () => {
    const p = populated();
    for (let k = 0; k < 5; k++) {
      const db = new Db(p);
      expect(db.quarantinedBackup).toBeNull();
      expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM bookmarks')?.n).toBe(3000);
      db.close();
    }
    fs.writeFileSync(integrityMarkerPath(p), 'stale');
    const db = new Db(p);
    expect(db.quarantinedBackup).toBeNull();
    expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM bookmarks')?.n).toBe(3000);
    db.close();
    expect(fs.existsSync(integrityMarkerPath(p))).toBe(false);
    expect(fs.readdirSync(path.dirname(p)).filter((f) => f.includes('corrupt'))).toEqual([]);
  });
});
