import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { HistoryRepo } from '../src/main/history';
import type { AppContext } from '../src/main/contracts';

function makeCtx(db: Db): AppContext {
  return { db } as unknown as AppContext;
}

describe('HistoryRepo.updateTitle', () => {
  let tmp: string;
  let db: Db;

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-hist-title-'));
    db = new Db(path.join(tmp, 'test.db'));
  });

  afterEach(() => {
    db.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('replaces the URL-derived title once the page reports its real title', () => {
    const ctx = makeCtx(db);
    const repo = new HistoryRepo(ctx);
    repo.add({ url: 'https://example.com/a', title: 'example.com' });
    repo.updateTitle('https://example.com/a', 'Alpha Page');
    const rows = repo.all();
    expect(rows).toHaveLength(1);
    expect(rows[0].title).toBe('Alpha Page');
    expect(rows[0].visitCount).toBe(1);
  });

  it('ignores empty titles, non-recordable URLs and unknown rows', () => {
    const ctx = makeCtx(db);
    const changed = vi.fn();
    const repo = new HistoryRepo(ctx, { onChanged: changed });
    repo.add({ url: 'https://example.com/a', title: 'example.com' });
    repo.updateTitle('https://example.com/a', '   ');
    repo.updateTitle('https://example.com/unknown', 'Ghost');
    repo.updateTitle('feverdream://settings', 'Settings');
    repo.updateTitle('about:blank', 'Blank');
    const rows = repo.all();
    expect(rows).toHaveLength(1);
    expect(rows[0].title).toBe('example.com');
    expect(rows.some((r) => r.title === 'Ghost')).toBe(false);
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('does not notify when the title is unchanged', () => {
    const ctx = makeCtx(db);
    const changed = vi.fn();
    const repo = new HistoryRepo(ctx, { onChanged: changed });
    repo.add({ url: 'https://example.com/a', title: 'Alpha' });
    repo.updateTitle('https://example.com/a', 'Alpha');
    expect(changed).toHaveBeenCalledTimes(1);
  });
});
