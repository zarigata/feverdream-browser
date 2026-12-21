import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { HistoryRepo } from '../src/main/history';

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-histseq-'));
  const db = new Db(path.join(dir, 't.db'));
  const repo = new HistoryRepo({ db, bus: { emit() {}, on() {} } } as unknown as ConstructorParameters<typeof HistoryRepo>[0]);
  return { db, repo };
}

describe('HistoryRepo remove → re-add sequences', () => {
  it('removeRange then re-add starts fresh', () => {
    const { db, repo } = setup();
    repo.add({ url: 'https://x.example/', title: 'X' });
    repo.add({ url: 'https://x.example/', title: 'X' });
    expect(repo.removeRange(0, Date.now() + 1000)).toBe(1);
    repo.add({ url: 'https://x.example/', title: 'X again' });
    const rows = repo.recent({ limit: 10 });
    expect(rows).toHaveLength(1);
    expect(rows[0].visitCount).toBe(1);
    db.close();
  });
  it('re-add with a case/port variant after remove creates one canonical row', () => {
    const { db, repo } = setup();
    repo.add({ url: 'https://x.example/', title: 'X' });
    repo.remove(repo.recent({ limit: 1 })[0].id);
    repo.add({ url: 'HTTPS://X.EXAMPLE:443/', title: 'X2' });
    repo.add({ url: 'https://x.example/', title: 'X3' });
    const rows = repo.recent({ limit: 10 });
    expect(rows).toHaveLength(1);
    expect(rows[0].visitCount).toBe(2);
    expect(rows[0].url).toBe('https://x.example/');
    db.close();
  });
  it('clear then re-add starts fresh', () => {
    const { db, repo } = setup();
    repo.add({ url: 'https://x.example/', title: 'X' });
    repo.clear();
    repo.add({ url: 'https://x.example/', title: 'Fresh' });
    expect(repo.recent({ limit: 10 })[0].visitCount).toBe(1);
    db.close();
  });
});
