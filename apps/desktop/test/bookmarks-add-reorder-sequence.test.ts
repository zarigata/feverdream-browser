import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { BookmarksRepo } from '../src/main/bookmarks';
import type { AppContext } from '../src/main/contracts';

const dirs: string[] = [];
const dbs: Db[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_700_000_000_000);
});

afterEach(() => {
  vi.useRealTimers();
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

function openRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-bm-seq-'));
  dirs.push(dir);
  const db = new Db(path.join(dir, 'test.db'));
  dbs.push(db);
  return new BookmarksRepo({ db } as unknown as AppContext);
}

describe('BookmarksRepo add / reorder / remove sequence', () => {
  it('repeated add of canonical variants updates in place (same id, same order, no duplicate)', () => {
    const repo = openRepo();
    const first = repo.add({ url: 'https://EXAMPLE.com:443/', title: 'First' });
    const second = repo.add({ url: 'https://example.com/', title: 'Second', folder: 'Work' });
    expect(second.id).toBe(first.id);
    expect(second.order).toBe(first.order);
    expect(second.title).toBe('Second');
    expect(second.folder).toBe('Work');
    expect(repo.list()).toHaveLength(1);
    expect(repo.list()[0]!.url).toBe('https://example.com/');
  });

  it('reorder with a full permutation renumbers; partial/duplicate/foreign lists are ignored', () => {
    const repo = openRepo();
    const a = repo.add({ url: 'https://a.example/', title: 'A' });
    const b = repo.add({ url: 'https://b.example/', title: 'B' });
    const c = repo.add({ url: 'https://c.example/', title: 'C' });
    repo.reorder([c.id, a.id, b.id]);
    expect(repo.list().map((x) => x.id)).toEqual([c.id, a.id, b.id]);
    expect(repo.list().map((x) => x.order)).toEqual([0, 1, 2]);
    // Partial list: no-op.
    repo.reorder([b.id, a.id]);
    expect(repo.list().map((x) => x.id)).toEqual([c.id, a.id, b.id]);
    // Duplicate id: no-op.
    repo.reorder([a.id, a.id, b.id]);
    expect(repo.list().map((x) => x.id)).toEqual([c.id, a.id, b.id]);
    // Foreign id: no-op.
    repo.reorder([a.id, b.id, 'nope']);
    expect(repo.list().map((x) => x.id)).toEqual([c.id, a.id, b.id]);
    // Reverse permutation works.
    repo.reorder([b.id, a.id, c.id]);
    expect(repo.list().map((x) => x.id)).toEqual([b.id, a.id, c.id]);
  });

  it('remove then re-add of the same URL creates a fresh row at the end', () => {
    const repo = openRepo();
    const a = repo.add({ url: 'https://a.example/', title: 'A' });
    repo.add({ url: 'https://b.example/', title: 'B' });
    repo.remove(a.id);
    expect(repo.list().map((x) => x.url)).toEqual(['https://b.example/']);
    const reAdded = repo.add({ url: 'https://A.example:443/', title: 'A again' });
    expect(reAdded.id).not.toBe(a.id);
    expect(repo.list().map((x) => x.url)).toEqual(['https://b.example/', 'https://a.example/']);
  });

  it('update to a URL already used by another bookmark returns current unchanged', () => {
    const repo = openRepo();
    const a = repo.add({ url: 'https://a.example/', title: 'A' });
    const b = repo.add({ url: 'https://b.example/', title: 'B' });
    const result = repo.update(a.id, { url: 'https://B.example:443/' });
    expect(result?.url).toBe('https://a.example/');
    expect(repo.findById(b.id)?.url).toBe('https://b.example/');
    expect(repo.list()).toHaveLength(2);
  });

  it('unsafe URLs rejected on add and update', () => {
    const repo = openRepo();
    expect(() => repo.add({ url: 'javascript:alert(1)', title: 'X' })).toThrow();
    expect(() => repo.add({ url: 'file:///etc/passwd', title: 'X' })).toThrow();
    const a = repo.add({ url: 'https://a.example/', title: 'A' });
    expect(repo.update(a.id, { url: 'data:text/html,hi' })?.url).toBe('https://a.example/');
    expect(repo.list()).toHaveLength(1);
  });
});
