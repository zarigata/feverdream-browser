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
const N = 1500;
function populated() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-pg-'));
  dirs.push(dir);
  const p = path.join(dir, 'feverdream.db');
  const db = new Db(p);
  db.tx(() => {
    for (let i = 0; i < N; i++) {
      db.run('INSERT INTO bookmarks (id, url, title, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 1)', `id${i}`, `https://s${i}.example/`, `t${i} ${'x'.repeat(30)}`, i);
      db.run("INSERT INTO history (id, url, title, visited_at) VALUES (?, ?, ?, ?)", `h${i}`, `https://h${i}.example/`, `h${i}`, i);
    }
  });
  db.raw.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  db.close();
  return p;
}

/** A user session: everything the UI would read, through table scans and through indexes. */
function session(db: InstanceType<typeof Db>): 'ok' | 'failed' {
  try {
    const bm = db.all<{ id: string; url: string }>('SELECT id, url FROM bookmarks ORDER BY sort_order');
    const byUrl = db.all<{ id: string }>('SELECT id FROM bookmarks ORDER BY url');
    const hist = db.all<{ id: string }>('SELECT id FROM history ORDER BY visited_at DESC');
    const one = db.get<{ id: string }>('SELECT id FROM bookmarks WHERE url = ?', 'https://s777.example/');
    db.run("INSERT OR REPLACE INTO meta (key, value) VALUES ('probe', ?)", String(Date.now()));
    if (bm.length && (bm.length !== byUrl.length || one?.id !== 'id777' || hist.length !== N)) return 'failed';
    return 'ok';
  } catch {
    return 'failed';
  }
}

describe('random single-page damage: recovered within two starts, never failing twice, no false quarantine (seed 81)', () => {
  it('60 seeded damage positions', () => {
    const rnd = mulberry32(81);
    const outcomes: Record<string, number> = {};
    for (let round = 0; round < 60; round++) {
      const p = populated();
      const buf = fs.readFileSync(p);
      const pages = buf.length / 4096;
      const page = Math.floor(rnd() * pages);
      const start = page * 4096 + (page === 0 ? 100 : 0);
      const orig = Buffer.from(buf);
      for (let i = start; i < (page + 1) * 4096; i++) buf[i] = Math.floor(rnd() * 256);
      fs.writeFileSync(p, buf);
      const ctx = `round ${round} page ${page}/${pages}`;

      const b1 = new Db(p);
      const s1 = b1.quarantinedBackup ? 'quarantined' : session(b1);
      b1.close();
      const b2 = new Db(p);
      const s2 = session(b2);
      const q2 = !!b2.quarantinedBackup;
      b2.close();

      const key = `${s1}->${q2 ? 'quarantined+' : ''}${s2}`;
      outcomes[key] = (outcomes[key] ?? 0) + 1;
      expect(s2, `${ctx}: second start must work (${key})`).toBe('ok');
      if (s1 === 'ok') expect(q2, `${ctx}: healthy-looking session must not be quarantined next start`).toBe(false);
      if (s1 === 'failed') expect(q2, `${ctx}: a failing session must be recovered on the next start`).toBe(true);
      expect(fs.existsSync(integrityMarkerPath(p)), `${ctx}: marker cleared`).toBe(false);
      if (!q2 && s1 !== 'quarantined') {
        // Damage in a structure no session read yet: the first read that hits it must
        // flag it, and the next start must recover.
        const b3 = new Db(p);
        let lateFail = false;
        try { expect(b3.all('SELECT id FROM bookmarks').length, `${ctx}: data intact when no quarantine`).toBe(N); } catch (e) { if (!/malformed/.test(String(e))) throw e; lateFail = true; }
        b3.close();
        if (lateFail) {
          outcomes.lateDetected = (outcomes.lateDetected ?? 0) + 1;
          expect(fs.existsSync(integrityMarkerPath(p)), `${ctx}: late failure flagged`).toBe(true);
          const b4 = new Db(p);
          expect(b4.quarantinedBackup, `${ctx}: late failure recovered next start`).not.toBeNull();
          expect(session(b4)).toBe('ok');
          b4.close();
        }
      }
      void orig;
    }
    console.log('[outcomes]', JSON.stringify(outcomes));
  }, 120000);
});
