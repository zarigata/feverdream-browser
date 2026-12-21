import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { HistoryRepo } from '../src/main/history';

describe('HistoryRepo remove → re-add within dedupe window', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  it('re-add after remove creates a fresh row with visit_count 1', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-hrr-'));
    const db = new Db(path.join(dir, 't.db'));
    const repo = new HistoryRepo({ db, bus: { emit() {}, on() {} } } as never);
    vi.setSystemTime(1_000_000);
    repo.add({ url: 'https://a.example/', title: 'A' });
    const id = db.get<{ id: string }>("SELECT id FROM history")!.id;
    repo.remove(id);
    expect(db.all('SELECT * FROM history')).toHaveLength(0);
    vi.setSystemTime(1_000_000 + 60_000); // well inside the 1h window
    repo.add({ url: 'https://a.example/', title: 'A' });
    const rows = db.all<{ visit_count: number }>('SELECT visit_count FROM history');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.visit_count).toBe(1);
    db.close();
  });
  it('clear → re-add also starts fresh', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-hrr2-'));
    const db = new Db(path.join(dir, 't.db'));
    const repo = new HistoryRepo({ db, bus: { emit() {}, on() {} } } as never);
    vi.setSystemTime(1_000_000);
    repo.add({ url: 'https://a.example/', title: 'A' });
    repo.add({ url: 'https://a.example/', title: 'A' });
    repo.clear();
    repo.add({ url: 'https://a.example/', title: 'A' });
    expect(db.get<{ visit_count: number }>("SELECT visit_count FROM history")!.visit_count).toBe(1);
    db.close();
  });
});
