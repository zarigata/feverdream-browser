import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { BookmarksRepo } from '../src/main/bookmarks';
import type { AppContext } from '../src/main/contracts';

const dirs: string[] = [];
let db: Db | undefined;

function openRepo(dir: string) {
  db = new Db(path.join(dir, 'test.db'));
  return new BookmarksRepo({ db } as unknown as AppContext);
}

afterEach(() => {
  db?.close();
  db = undefined;
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

describe('bookmarks input-to-state: unsafe, duplicate, restart', () => {
  it('unsafe schemes throw and leave the store empty', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-bm-'));
    dirs.push(dir);
    const repo = openRepo(dir);
    for (const bad of [
      'javascript:alert(1)', 'JAVASCRIPT:alert(1)', '  javascript:alert(1)',
      'file:///etc/passwd', 'data:text/html,x', 'vbscript:msgbox', 'place:foo',
      '', '   ',
    ]) {
      expect(() => repo.add({ url: bad, title: 'X' }), `url=${JSON.stringify(bad)}`).toThrow();
    }
    expect(repo.list()).toEqual([]);
  });

  it('canonical variants (case, default port) dedupe to one row via upsert', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-bm1-'));
    dirs.push(dir);
    const repo = openRepo(dir);
    const first = repo.add({ url: 'https://EXAMPLE.COM:443/page', title: 'First' });
    const second = repo.add({ url: 'https://example.com/page', title: 'Second' });
    const third = repo.add({ url: 'HTTPS://example.com:443/page', title: 'Third' });
    expect(second.id).toBe(first.id);
    expect(third.id).toBe(first.id);
    expect(repo.list()).toHaveLength(1);
    expect(repo.list()[0].title).toBe('Third'); // last write wins on title
  });

  it('non-default port is a distinct bookmark (not merged)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-bm2-'));
    dirs.push(dir);
    const repo = openRepo(dir);
    repo.add({ url: 'https://example.com:80/page', title: 'Port80' });
    repo.add({ url: 'https://example.com/page', title: 'Default' });
    expect(repo.list()).toHaveLength(2);
  });

  it('bookmarks survive a restart and dedupe still applies after reopen', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-bm3-'));
    dirs.push(dir);
    let repo = openRepo(dir);
    const first = repo.add({ url: 'https://example.com/keep', title: 'Keep' });
    db!.close();
    repo = openRepo(dir);
    expect(repo.list()).toHaveLength(1);
    expect(repo.list()[0].id).toBe(first.id);
    const again = repo.add({ url: 'HTTPS://EXAMPLE.COM:443/keep', title: 'Keep' });
    expect(again.id).toBe(first.id);
    expect(repo.list()).toHaveLength(1);
  });
});
