import { describe, it, expect, vi, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

vi.mock('../src/main/logger', () => ({ log: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
const { Db } = await import('../src/main/db');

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

describe('valid header + damaged pages is quarantined at open, not left failing every query (variation 78)', () => {
  for (const seed of [78, 7878, 787878]) {
    it(`seed ${seed}: garbage second half -> byte-identical backup, fresh working DB`, () => {
      const p = populated();
      const buf = fs.readFileSync(p);
      const rnd = mulberry32(seed);
      for (let i = Math.floor(buf.length / 2); i < buf.length; i++) buf[i] = Math.floor(rnd() * 256);
      fs.writeFileSync(p, buf);
      const db = new Db(p);
      expect(db.quarantinedBackup, 'quarantined').toMatch(/\.corrupt-\d+-\d+$/);
      expect(fs.readFileSync(db.quarantinedBackup!).equals(buf), 'backup is the damaged file, untouched').toBe(true);
      expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM bookmarks')?.n).toBe(0);
      db.run("INSERT INTO meta (key, value) VALUES ('probe', '1')");
      expect(db.get<{ value: string }>("SELECT value FROM meta WHERE key = 'probe'")?.value).toBe('1');
      db.close();
    });
  }

  it('a healthy populated database is never quarantined (5 reopens)', () => {
    const p = populated();
    for (let k = 0; k < 5; k++) {
      const db = new Db(p);
      expect(db.quarantinedBackup).toBeNull();
      expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM bookmarks')?.n).toBe(3000);
      db.close();
    }
    expect(fs.readdirSync(path.dirname(p)).filter((f) => f.includes('corrupt'))).toEqual([]);
  });
});
