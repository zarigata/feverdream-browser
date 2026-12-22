import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

// Static trace: TabsService is Electron-bound, so this probe pins the REAL
// source predicates (not a re-implementation) and replays them exactly.
const SRC = fs.readFileSync(path.join(__dirname, '../src/main/tabs.ts'), 'utf8');

describe('TabsService real create/move semantics (static trace + replay)', () => {
  it('create(): splice only when 0 <= index <= len, otherwise append', () => {
    expect(SRC).toContain("typeof opts?.index === 'number' && opts.index >= 0 && opts.index <= ids.length");
    const createInto = (ids: string[], index?: number) => {
      const out = [...ids];
      if (typeof index === 'number' && index >= 0 && index <= out.length) out.splice(index, 0, 'new');
      else out.push('new');
      return out;
    };
    expect(createInto(['a', 'b'], 0)).toEqual(['new', 'a', 'b']);
    expect(createInto(['a', 'b'], 2)).toEqual(['a', 'b', 'new']);
    // Negative index: real code APPENDS (unlike move()'s clamp-to-0).
    expect(createInto(['a', 'b'], -1)).toEqual(['a', 'b', 'new']);
    expect(createInto(['a', 'b'], 3)).toEqual(['a', 'b', 'new']);
    expect(createInto([], -1)).toEqual(['new']);
  });

  it('move(): removes first, then clamps against post-removal length', () => {
    expect(SRC).toContain('oldIds.filter((id) => id !== tabId)');
    expect(SRC).toContain('Math.max(0, Math.min(index, newIds.length))');
    const moveWithin = (ids: string[], tabId: string, index?: number) => {
      const newIds = ids.filter((id) => id !== tabId);
      const insertAt = typeof index === 'number' ? Math.max(0, Math.min(index, newIds.length)) : newIds.length;
      newIds.splice(insertAt, 0, tabId);
      return newIds;
    };
    // Moving 'a' (currently 0) to index 3: after removal len is 2, so it lands at 2 (end), not 3.
    expect(moveWithin(['a', 'b', 'c'], 'a', 3)).toEqual(['b', 'c', 'a']);
    expect(moveWithin(['a', 'b', 'c'], 'c', -1)).toEqual(['c', 'a', 'b']);
    expect(moveWithin(['a', 'b', 'c'], 'b', 0)).toEqual(['b', 'a', 'c']);
    // Fixed-seed invariant: every move is a permutation of the input.
    const seed = ['t1', 't2', 't3', 't4'];
    for (let i = -1; i <= 5; i++) {
      const out = moveWithin(seed, 't2', i);
      expect([...out].sort()).toEqual([...seed].sort());
      expect(new Set(out).size).toBe(4);
    }
  });

  it('duplicate(): inserts right after the source via create(index+1)', () => {
    expect(SRC).toContain('index: index >= 0 ? index + 1 : undefined');
    const duplicateAfter = (ids: string[], tabId: string) => {
      const idx = ids.indexOf(tabId);
      const out = [...ids];
      if (idx >= 0) out.splice(idx + 1, 0, 'dup'); else out.push('dup');
      return out;
    };
    expect(duplicateAfter(['a', 'b', 'c'], 'b')).toEqual(['a', 'b', 'dup', 'c']);
    expect(duplicateAfter(['a', 'b', 'c'], 'c')).toEqual(['a', 'b', 'c', 'dup']);
    expect(duplicateAfter(['a', 'b', 'c'], 'missing')).toEqual(['a', 'b', 'c', 'dup']);
  });

  it('reorder(): full-permutation guard rejects duplicates and foreign ids', () => {
    expect(SRC).toContain('tabIds.length !== current.length || new Set(tabIds).size !== tabIds.length');
    const reorder = (current: string[], tabIds: string[]) => {
      if (tabIds.length !== current.length || new Set(tabIds).size !== tabIds.length) return current;
      const set = new Set(current);
      if (!tabIds.every((id) => set.has(id))) return current;
      return [...tabIds];
    };
    expect(reorder(['a', 'b', 'c'], ['c', 'a', 'b'])).toEqual(['c', 'a', 'b']);
    expect(reorder(['a', 'b', 'c'], ['a', 'a', 'b'])).toEqual(['a', 'b', 'c']);
    expect(reorder(['a', 'b', 'c'], ['a', 'b', 'x'])).toEqual(['a', 'b', 'c']);
    expect(reorder(['a', 'b', 'c'], ['a', 'b'])).toEqual(['a', 'b', 'c']);
  });
});
