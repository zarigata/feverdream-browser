import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { HistoryRepo } from '../src/main/history';

function makeRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-histbound-'));
  const db = new Db(path.join(dir, 'test.db'));
  const ctx = { db, bus: { emit() {}, on() {} } } as unknown as ConstructorParameters<typeof HistoryRepo>[0];
  const repo = new HistoryRepo(ctx);
  for (let i = 0; i < 5; i++) repo.add({ url: `https://h${i}.example/`, title: `H${i}` });
  return repo;
}

describe('HistoryRepo limit/offset boundaries', () => {
  it('limit -1 clamps to 0 (no rows)', () => {
    expect(makeRepo().recent({ limit: -1 })).toHaveLength(0);
  });
  it('limit 0 returns no rows', () => {
    expect(makeRepo().recent({ limit: 0 })).toHaveLength(0);
  });
  it('limit 1 returns exactly one of the seeded rows (same-ms ties are unspecified)', () => {
    const rows = makeRepo().recent({ limit: 1 });
    expect(rows).toHaveLength(1);
    expect(rows[0].url).toMatch(/^https:\/\/h\d\.example\/$/);
  });
  it('limit beyond row count returns all 5; fractional limit floors', () => {
    expect(makeRepo().recent({ limit: 9999 })).toHaveLength(5);
    expect(makeRepo().recent({ limit: 2.9 })).toHaveLength(2);
  });
  it('search limit -1 returns no rows; search limit 1 returns one', () => {
    expect(makeRepo().search('h', -1)).toHaveLength(0);
    expect(makeRepo().search('h', 1)).toHaveLength(1);
  });
});
