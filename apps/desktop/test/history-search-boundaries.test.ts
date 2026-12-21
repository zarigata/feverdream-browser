import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { HistoryRepo } from '../src/main/history';

function make() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-hsb-'));
  const db = new Db(path.join(dir, 't.db'));
  const rows: Array<[string, string, string]> = [
    ['h1', 'https://example.com/100%-off', '100% off sale'],
    ['h2', 'https://example.com/100Xoff', '100X off'],
    ['h3', 'https://example.com/a_b', 'under_score'],
    ['h4', 'https://example.com/aXb', 'underXscore'],
    ['h5', 'https://example.com/back\\slash', 'back\\slash'],
  ];
  for (const [id, url, title] of rows) {
    db.run('INSERT INTO history (id, url, title, favicon, visited_at, visit_count, transition) VALUES (?, ?, ?, ?, ?, ?, ?)', id, url, title, null, 1000, 1, 'link');
  }
  return { db, repo: new HistoryRepo({ db, bus: { emit() {}, on() {} } } as never) };
}

describe('HistoryRepo.search LIKE escaping', () => {
  it('percent matches literally, not as wildcard', () => {
    const { db, repo } = make();
    expect(repo.search('100%').map((r) => r.id)).toEqual(['h1']);
    db.close();
  });
  it('underscore matches literally, not as single-char wildcard', () => {
    const { db, repo } = make();
    expect(repo.search('a_b').map((r) => r.id)).toEqual(['h3']);
    db.close();
  });
  it('backslash matches literally', () => {
    const { db, repo } = make();
    expect(repo.search('back\\slash').map((r) => r.id)).toEqual(['h5']);
    db.close();
  });
  it('empty query returns recent (limit respected)', () => {
    const { db, repo } = make();
    expect(repo.search('')).toHaveLength(5);
    expect(repo.search('   ', 2)).toHaveLength(2);
    db.close();
  });
});
