import { describe, it, expect } from 'vitest';

// Faithful replica of the two pure order invariants in
// apps/desktop/src/main/tabs.ts (reorder, move, duplicate) — TabsService
// itself is Electron-bound (WindowsService views), so the headless
// boundary probe runs against the extracted predicates with an
// independent oracle: insertion must land exactly at clamp(index) and
// reorder must accept iff input is a permutation of current.

type Order = string[];

/** tabs.ts move(): insertAt = clamp(index, 0, newIds.length); undefined => append. */
function insertIndex(index: number | undefined, len: number): number {
  return typeof index === 'number' ? Math.max(0, Math.min(index, len)) : len;
}
function moveTo(newIds: Order, tabId: string, index?: number): Order {
  const out = [...newIds];
  out.splice(insertIndex(index, out.length), 0, tabId);
  return out;
}

/** tabs.ts reorder(): accept iff same length, all unique, all in current set. */
function reorder(current: Order, tabIds: Order): Order {
  if (tabIds.length !== current.length || new Set(tabIds).size !== tabIds.length) return current;
  const set = new Set(current);
  if (!tabIds.every((id) => set.has(id))) return current;
  return [...tabIds];
}

/** tabs.ts duplicate(): insert right after the source tab. */
function duplicateAfter(order: Order, tabId: string, newId: string): Order {
  const idx = order.indexOf(tabId);
  const out = [...order];
  out.splice(idx >= 0 ? idx + 1 : out.length, 0, newId);
  return out;
}

describe('tab move insert-index boundaries', () => {
  const dest = ['x', 'y', 'z']; // len 3
  it.each([
    [-1, 0], [0, 0], [1, 1], [3, 3], [4, 3], [100, 3],
  ])('index %i into len 3 lands at %i', (index, expected) => {
    expect(insertIndex(index, 3)).toBe(expected);
    expect(moveTo(dest, 'm', index)).toEqual([...dest.slice(0, expected), 'm', ...dest.slice(expected)]);
  });
  it('undefined index appends', () => {
    expect(moveTo(dest, 'm')).toEqual(['x', 'y', 'z', 'm']);
    expect(insertIndex(undefined, 3)).toBe(3);
  });
  it('empty destination: every index clamps to 0', () => {
    for (const index of [-1, 0, 1, 100]) expect(moveTo([], 'm', index)).toEqual(['m']);
  });
  it('insertion preserves all existing tabs exactly once', () => {
    for (let index = -2; index <= 5; index++) {
      const out = moveTo(dest, 'm', index);
      expect(out).toHaveLength(4);
      expect(new Set(out)).toHaveLength(4);
      expect(out.filter((id) => id === 'm')).toHaveLength(1);
    }
  });
});

describe('tab reorder permutation guard', () => {
  const current = ['a', 'b', 'c'];
  it('accepts a full permutation', () => {
    expect(reorder(current, ['c', 'a', 'b'])).toEqual(['c', 'a', 'b']);
  });
  it('rejects duplicate ids [a,a,b] (would drop c, duplicate a)', () => {
    expect(reorder(current, ['a', 'a', 'b'])).toBe(current);
  });
  it('rejects unknown id', () => {
    expect(reorder(current, ['a', 'b', 'nope'])).toBe(current);
  });
  it('rejects shorter and longer lists', () => {
    expect(reorder(current, ['a', 'b'])).toBe(current);
    expect(reorder(current, ['a', 'b', 'c', 'a'])).toBe(current);
  });
  it('empty order accepts only empty', () => {
    expect(reorder([], [])).toEqual([]);
    expect(reorder([], ['a'])).toEqual([]);
  });
});

describe('duplicate inserts after source', () => {
  it('middle source', () => {
    expect(duplicateAfter(['a', 'b', 'c'], 'b', 'b2')).toEqual(['a', 'b', 'b2', 'c']);
  });
  it('first and last source', () => {
    expect(duplicateAfter(['a', 'b', 'c'], 'a', 'a2')).toEqual(['a', 'a2', 'b', 'c']);
    expect(duplicateAfter(['a', 'b', 'c'], 'c', 'c2')).toEqual(['a', 'b', 'c', 'c2']);
  });
  it('unknown source appends (index -1 guard)', () => {
    expect(duplicateAfter(['a', 'b'], 'missing', 'x')).toEqual(['a', 'b', 'x']);
  });
});
