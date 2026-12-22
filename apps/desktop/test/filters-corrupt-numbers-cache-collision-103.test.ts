import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadFilterLists, persistFilterLists, listCachePath } from '../src/main/filters';

// Disposable-fixture probe (variation 103): a damaged filters.json loaded ruleCount
// Infinity/-3 and lastUpdated -5/1.5 as-is (Settings showed "∞", "-3", 1969), and
// custom ids "My/List" + "My_List" (or "EasyList" on case-insensitive disks) shared one cache file.
const dirs: string[] = [];
const fixture = (saved: unknown) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fv-flt-'));
  dirs.push(dir);
  fs.writeFileSync(path.join(dir, 'filters.json'), typeof saved === 'string' ? saved : JSON.stringify(saved));
  return dir;
};
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

describe('filters.json with damaged numbers', () => {
  it('drops impossible ruleCount/lastUpdated so the rebuild recounts, keeps valid ones', () => {
    const dir = fixture('[{"id":"easylist","enabled":false,"ruleCount":1e999,"lastUpdated":-5},{"id":"easyprivacy","ruleCount":-3,"lastUpdated":1.5},{"id":"peter-lowe","ruleCount":0,"lastUpdated":1700000000000},{"id":"urlhaus","ruleCount":2.5,"lastUpdated":0}]');
    const [a, b, c, d] = loadFilterLists(dir);
    expect(a).toMatchObject({ id: 'easylist', enabled: false });
    expect(a.ruleCount).toBeUndefined();
    expect(a.lastUpdated).toBeUndefined();
    expect(b.ruleCount).toBeUndefined();
    expect(b.lastUpdated).toBeUndefined();
    expect(c).toMatchObject({ ruleCount: 0, lastUpdated: 1700000000000 });
    expect(loadFilterLists(dir).find((l) => l.id === 'urlhaus')?.ruleCount).toBeUndefined();
    expect(d.id).toBe('ublock-badware');
  });
  it('the same values survive a save/restart unchanged', () => {
    const dir = fixture([{ id: 'easylist', ruleCount: 1e999 }, { id: 'peter-lowe', ruleCount: 12, lastUpdated: 1700000000000 }]);
    const first = loadFilterLists(dir);
    persistFilterLists(dir, first);
    expect(loadFilterLists(dir)).toEqual(first);
  });
});

describe('filters.json custom ids that share a cache file', () => {
  it('keeps only the first list per cache file, never one that shadows a built-in', () => {
    const dir = fixture([
      { id: 'My/List', url: 'https://a.example/x.txt' },
      { id: 'My_List', url: 'https://b.example/y.txt' },
      { id: 'my_list', url: 'https://b.example/z.txt' },
      { id: 'EasyList', url: 'https://c.example/z.txt' },
      { id: 'other', url: 'https://d.example/o.txt' },
    ]);
    const custom = loadFilterLists(dir).filter((l) => !l.default);
    expect(custom.map((l) => l.id)).toEqual(['My/List', 'other']);
    const files = loadFilterLists(dir).map((l) => path.basename(listCachePath(dir, l.id)).toLowerCase());
    expect(new Set(files).size).toBe(files.length);
  });
});
