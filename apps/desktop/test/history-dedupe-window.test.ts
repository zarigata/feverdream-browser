import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { HistoryRepo } from '../src/main/history';

const HOUR = 60 * 60 * 1000;

describe('HistoryRepo dedupe window boundary', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  function make() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-hdw-'));
    const db = new Db(path.join(dir, 't.db'));
    return { db, repo: new HistoryRepo({ db, bus: { emit() {}, on() {} } } as never) };
  }
  it('1h - 1ms: dedupes (visit_count 2, one row)', () => {
    const { db, repo } = make();
    vi.setSystemTime(1_000_000);
    repo.add({ url: 'https://a.example/', title: 'A' });
    vi.setSystemTime(1_000_000 + HOUR - 1);
    repo.add({ url: 'https://a.example/', title: 'A' });
    expect(db.all('SELECT COUNT(*) AS n FROM history').at(0) as { n: number }).toEqual({ n: 1 });
    expect(db.get<{ visit_count: number }>("SELECT visit_count FROM history")!.visit_count).toBe(2);
    db.close();
  });
  it('exactly 1h: dedupes (<= window)', () => {
    const { db, repo } = make();
    vi.setSystemTime(1_000_000);
    repo.add({ url: 'https://a.example/', title: 'A' });
    vi.setSystemTime(1_000_000 + HOUR);
    repo.add({ url: 'https://a.example/', title: 'A' });
    expect(db.all('SELECT COUNT(*) AS n FROM history').at(0) as { n: number }).toEqual({ n: 1 });
    db.close();
  });
  it('1h + 1ms: new row', () => {
    const { db, repo } = make();
    vi.setSystemTime(1_000_000);
    repo.add({ url: 'https://a.example/', title: 'A' });
    vi.setSystemTime(1_000_000 + HOUR + 1);
    repo.add({ url: 'https://a.example/', title: 'A' });
    expect(db.all('SELECT COUNT(*) AS n FROM history').at(0) as { n: number }).toEqual({ n: 2 });
    db.close();
  });
});
