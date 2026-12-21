import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { HistoryRepo } from '../src/main/history';

function seeded() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-hrr-'));
  const db = new Db(path.join(dir, 't.db'));
  for (let i = 0; i < 5; i++) {
    db.run('INSERT INTO history (id, url, title, favicon, visited_at, visit_count, transition) VALUES (?, ?, ?, ?, ?, ?, ?)',
      `h${i}`, `https://s${i}.example/`, `S${i}`, null, 1000 + i * 100, 1, 'link');
  }
  return { db, repo: new HistoryRepo({ db, bus: { emit() {}, on() {} } } as never) };
}

describe('HistoryRepo.removeRange boundaries', () => {
  it('inclusive: start and end edges deleted', () => {
    const { db, repo } = seeded();
    expect(repo.removeRange(1200, 1400)).toBe(3);
    expect(db.all('SELECT url FROM history ORDER BY visited_at').map((r) => (r as { url: string }).url))
      .toEqual(['https://s0.example/', 'https://s1.example/']);
    db.close();
  });
  it('one below start (1199) and one above end (1401) keep the edges', () => {
    const { db, repo } = seeded();
    expect(repo.removeRange(1199, 1401)).toBe(3);
    expect(repo.removeRange(1199, 1199)).toBe(0);
    expect(repo.removeRange(1401, 1401)).toBe(0);
    db.close();
  });
  it('single-point range removes exactly one row', () => {
    const { db, repo } = seeded();
    expect(repo.removeRange(1300, 1300)).toBe(1);
    expect(db.all('SELECT COUNT(*) AS n FROM history').at(0) as { n: number }).toEqual({ n: 4 });
    db.close();
  });
  it('empty range (start > end) removes nothing', () => {
    const { db, repo } = seeded();
    expect(repo.removeRange(1400, 1200)).toBe(0);
    db.close();
  });
});
