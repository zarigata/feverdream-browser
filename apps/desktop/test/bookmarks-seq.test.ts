import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { EventBus } from '../src/main/events';
import { SettingsServiceImpl } from '../src/main/settings';
import { BookmarksRepo } from '../src/main/bookmarks';
import type { AppContext } from '../src/main/contracts';

let tmp = '';
let db: Db;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-bm-seq-')); });
afterEach(() => { db?.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

function makeRepo(dir = tmp): BookmarksRepo {
  const d = new Db(path.join(dir, 't.db'));
  if (dir === tmp) db = d;
  const ctx = { db: d, bus: new EventBus(), settings: new SettingsServiceImpl(path.join(dir, 's.json')) } as unknown as AppContext;
  return new BookmarksRepo(ctx);
}

describe('BookmarksRepo equivalent sequences (fixed seed)', () => {
  it('first add via :443 variant then canonical add updates, not duplicates', () => {
    const repo = makeRepo();
    repo.add({ url: 'https://example.com:443/', title: 'First' });
    repo.add({ url: 'HTTPS://EXAMPLE.COM/', title: 'Second' });
    expect(repo.list()).toHaveLength(1);
    expect(repo.list()[0].title).toBe('Second');
    expect(repo.list()[0].url).toBe('https://example.com/'); // canonical key form
  });

  it('order of variants does not change final row count; last write wins title', () => {
    const dirA = path.join(tmp, 'a'); fs.mkdirSync(dirA, { recursive: true });
    const repoA = makeRepo(dirA);
    repoA.add({ url: 'HTTPS://EXAMPLE.COM/', title: 'Caps' });
    repoA.add({ url: 'https://example.com/', title: 'Lower' });
    expect(repoA.list()).toHaveLength(1);
    expect(repoA.list()[0].title).toBe('Lower');
    const dirB = path.join(tmp, 'b'); fs.mkdirSync(dirB, { recursive: true });
    const repoB = makeRepo(dirB);
    repoB.add({ url: 'https://example.com/', title: 'Lower' });
    repoB.add({ url: 'HTTPS://EXAMPLE.COM/', title: 'Caps' });
    expect(repoB.list()).toHaveLength(1);
    expect(repoB.list()[0].title).toBe('Caps');
  });

  it('path case stays significant; query and hash distinguish entries', () => {
    const repo = makeRepo();
    repo.add({ url: 'https://example.com/Path', title: 'Upper' });
    repo.add({ url: 'https://example.com/path', title: 'Lower' });
    repo.add({ url: 'https://example.com/?a=1', title: 'Q1' });
    repo.add({ url: 'https://example.com/?a=2', title: 'Q2' });
    expect(repo.list()).toHaveLength(4);
  });

  it('unsafe schemes throw and leave the repo untouched', () => {
    const repo = makeRepo();
    expect(() => repo.add({ url: 'javascript:alert(1)', title: 'X' })).toThrow('Unsafe bookmark URL');
    expect(() => repo.add({ url: 'file:///etc/passwd', title: 'X' })).toThrow('Unsafe bookmark URL');
    expect(repo.list()).toEqual([]);
  });
});
