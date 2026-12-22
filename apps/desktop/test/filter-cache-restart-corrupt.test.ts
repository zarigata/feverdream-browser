import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeCachedList, readCachedList, listCacheStamp, listCachePath, persistFilterLists, loadFilterLists, normalizeFilterLists, computeEngineKey } from '../src/main/filters';

const mk = () => fs.mkdtempSync(path.join(os.tmpdir(), 'fd-filt-'));

describe('filter list cache: restart / corrupt / defaults', () => {
  it('write then read round-trips across fresh reads; missing id -> null', () => {
    const dir = mk();
    expect(readCachedList(dir, 'basic')).toBeNull();
    expect(listCacheStamp(dir, 'basic')).toBeNull();
    writeCachedList(dir, 'basic', '||ads.example^\n! comment\n');
    expect(readCachedList(dir, 'basic')).toBe('||ads.example^\n! comment\n');
    expect(listCacheStamp(dir, 'basic')!.size).toBe(Buffer.byteLength('||ads.example^\n! comment\n'));
    // Ids are sanitized: ../ traversal cannot escape lists/.
    expect(path.dirname(listCachePath(dir, '../../evil'))).toBe(path.join(dir, 'lists'));
    expect(path.basename(listCachePath(dir, '../../evil'))).toBe('.._.._evil.txt'); // slashes replaced; stays in lists/
  });

  it('persist/load round-trips; corrupt filters.json falls back to defaults', () => {
    const dir = mk();
    const defs = loadFilterLists(dir);
    expect(defs.length).toBeGreaterThan(0);
    persistFilterLists(dir, defs);
    expect(loadFilterLists(dir)).toEqual(defs);
    fs.writeFileSync(path.join(dir, 'filters.json'), '{corrupt');
    expect(loadFilterLists(dir)).toEqual(defs);
    fs.writeFileSync(path.join(dir, 'filters.json'), '["not-an-object"]');
    expect(loadFilterLists(dir)).toEqual(defs);
  });

  it('saved enabled flags merge; saved url cannot redirect a default list', () => {
    const base = loadFilterLists(mk());
    const target = base[0];
    const merged = normalizeFilterLists([{ id: target.id, enabled: !target.enabled, url: 'https://evil.example/x' }]);
    const got = merged.find((l) => l.id === target.id)!;
    expect(got.enabled).toBe(!target.enabled);
    expect(got.url).toBe(target.url);
    expect(got.default).toBe(true);
  });

  it('computeEngineKey changes when a cached list content changes, stable otherwise', () => {
    const dir = mk();
    const lists = loadFilterLists(dir);
    writeCachedList(dir, lists[0].id, 'rule-1');
    const k1 = computeEngineKey(dir, lists);
    expect(computeEngineKey(dir, lists)).toBe(k1);
    // Same-length rewrite within the same rounded ms is indistinguishable
    // by (mtimeMs, size); a length change must invalidate the key.
    writeCachedList(dir, lists[0].id, 'rule-2-longer');
    expect(computeEngineKey(dir, lists)).not.toBe(k1);
  });
});
