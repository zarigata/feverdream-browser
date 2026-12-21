import { describe, expect, it, vi, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { HistoryRepo } from '../src/main/history';

afterEach(() => vi.useRealTimers());

function seedAndAdd(ageMs: number) {
  const NOW = 1_700_000_000_000;
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-hdexact-'));
  const db = new Db(path.join(dir, 'test.db'));
  db.run(
    'INSERT INTO history (id, url, title, favicon, visited_at, visit_count, transition) VALUES (?, ?, ?, ?, ?, ?, ?)',
    'seed', 'https://example.com/', 'Seed', null, NOW - ageMs, 1, 'link',
  );
  const ctx = { db, bus: { emit() {}, on() {} } } as unknown as ConstructorParameters<typeof HistoryRepo>[0];
  new HistoryRepo(ctx).add({ url: 'https://example.com/', title: 'New' });
  const rows = db.all<{ id: string; visit_count: number }>('SELECT id, visit_count FROM history ORDER BY visited_at DESC');
  db.close();
  return rows;
}

describe('HistoryRepo dedupe window exact boundary', () => {
  const HOUR = 60 * 60 * 1000;
  it('exactly HOUR: dedupes (<=)', () => {
    const rows = seedAndAdd(HOUR);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({ id: 'seed', visit_count: 2 });
  });
  it('HOUR + 1ms: new row', () => {
    const rows = seedAndAdd(HOUR + 1);
    expect(rows).toHaveLength(2);
    expect(rows[0].visit_count).toBe(1);
    expect(rows[1]).toEqual({ id: 'seed', visit_count: 1 });
  });
  it('HOUR - 1ms: dedupes', () => {
    const rows = seedAndAdd(HOUR - 1);
    expect(rows).toHaveLength(1);
    expect(rows[0].visit_count).toBe(2);
  });
});
