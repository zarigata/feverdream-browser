import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { HistoryRepo } from '../src/main/history';
import type { AppContext } from '../src/main/contracts';

const dirs: string[] = [];
const dbs: Db[] = [];

function openRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-hs-'));
  dirs.push(dir);
  const db = new Db(path.join(dir, 'test.db'));
  dbs.push(db);
  return new HistoryRepo({ db } as unknown as AppContext);
}

afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

describe('HistoryRepo.search wildcard escaping and limit bounds', () => {
  it('LIKE wildcards % and _ match literally, not as wildcards', () => {
    const repo = openRepo();
    repo.add({ url: 'https://ex.example/100%off', title: 'Sale 100% off' });
    repo.add({ url: 'https://ex.example/1000off', title: 'Sale 1000 off' });
    repo.add({ url: 'https://ex.example/a_b', title: 'under_score a_b' });
    repo.add({ url: 'https://ex.example/axb', title: 'axb plain' });
    // URL parsing normalizes backslashes to '/' in special schemes, so the
    // backslash probe goes through the title column instead.
    repo.add({ url: 'https://ex.example/backslash', title: 'path C:\\Users\\x' });

    const pct = repo.search('100%');
    expect(pct.map((r) => r.url)).toEqual(['https://ex.example/100%off']);
    const under = repo.search('a_b');
    expect(under.map((r) => r.url)).toEqual(['https://ex.example/a_b']);
    const back = repo.search('C:\\Users');
    expect(back.map((r) => r.url)).toEqual(['https://ex.example/backslash']);
    // A lone % must not match every row.
    expect(repo.search('%')).toHaveLength(1);
    expect(repo.search('%')[0]!.url).toBe('https://ex.example/100%off');
    // A lone _ must not match every row.
    expect(repo.search('_')).toHaveLength(1);
  });

  it('limit boundaries: -1 and 0 return nothing; 1 and 1.9 return one; NaN falls back', () => {
    const repo = openRepo();
    repo.add({ url: 'https://ex.example/one', title: 'hit one' });
    repo.add({ url: 'https://ex.example/two', title: 'hit two' });
    repo.add({ url: 'https://ex.example/three', title: 'hit three' });
    expect(repo.search('hit', -1)).toHaveLength(0);
    expect(repo.search('hit', 0)).toHaveLength(0);
    expect(repo.search('hit', 1)).toHaveLength(1);
    expect(repo.search('hit', 1.9)).toHaveLength(1);
    expect(repo.search('hit', 2.9)).toHaveLength(2);
    expect(repo.search('hit', NaN)).toHaveLength(3); // fallback 50
    expect(repo.search('hit', Infinity)).toHaveLength(3);
  });

  it('empty query returns recent() bounded by the same limit clamp', () => {
    const repo = openRepo();
    repo.add({ url: 'https://ex.example/one', title: 'one' });
    repo.add({ url: 'https://ex.example/two', title: 'two' });
    expect(repo.search('', -1)).toHaveLength(0);
    expect(repo.search('   ', 1)).toHaveLength(1);
    expect(repo.search('')).toHaveLength(2);
  });
});
