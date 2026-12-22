import { describe, it, expect } from 'vitest';

// Faithful replicas of the remaining pure ordering rules in
// apps/desktop/src/main/tabs.ts (TabManager is Electron-bound, so the
// headless probe runs against extracted predicates with an independent
// oracle derived from the source lines).

/** tabs.ts create(): insert only when 0 <= index <= ids.length, else append. */
function createAt(ids: string[], newId: string, index?: number): string[] {
  const out = [...ids];
  if (typeof index === 'number' && index >= 0 && index <= out.length) out.splice(index, 0, newId);
  else out.push(newId);
  return out;
}

/** tabs.ts close(): active successor = nextIds[min(index, nextIds.length - 1)]. */
function closeSuccessor(ids: string[], closingIndex: number): string | null {
  const nextIds = ids.filter((_, i) => i !== closingIndex);
  if (nextIds.length === 0) return null;
  return nextIds[Math.min(closingIndex, nextIds.length - 1)]!;
}

/** tabs.ts closeToRight(): close ids.slice(idx + 1). */
function closeToRightIds(ids: string[], idx: number): string[] {
  return ids.slice(idx + 1);
}

/** tabs.ts close(): closedStack capped at 25 (shift drops oldest). */
function pushClosed(stack: string[], entry: string): string[] {
  const out = [...stack, entry];
  if (out.length > 25) out.shift();
  return out;
}

describe('tab create index boundaries', () => {
  it.each([
    [-1, ['a', 'b', 'n']], [0, ['n', 'a', 'b']], [1, ['a', 'n', 'b']],
    [2, ['a', 'b', 'n']], [3, ['a', 'b', 'n']], [100, ['a', 'b', 'n']],
  ])('index %i into len 2 -> %j', (index, expected) => {
    expect(createAt(['a', 'b'], 'n', index)).toEqual(expected);
  });
  it('undefined index appends; empty list accepts index 0', () => {
    expect(createAt(['a'], 'n')).toEqual(['a', 'n']);
    expect(createAt([], 'n', 0)).toEqual(['n']);
    expect(createAt([], 'n', 1)).toEqual(['n']); // 1 > len 0 -> append (same result)
  });
});

describe('tab close active successor', () => {
  it('closing first tab activates the tab sliding into its slot', () => {
    expect(closeSuccessor(['a', 'b', 'c'], 0)).toBe('b');
  });
  it('closing middle tab activates the next tab', () => {
    expect(closeSuccessor(['a', 'b', 'c'], 1)).toBe('c');
  });
  it('closing last tab activates the new last tab (index clamped)', () => {
    expect(closeSuccessor(['a', 'b', 'c'], 2)).toBe('b');
  });
  it('closing the only tab leaves no successor', () => {
    expect(closeSuccessor(['a'], 0)).toBeNull();
  });
});

describe('tab closeToRight boundaries', () => {
  it('last tab closes nothing; first tab closes all others', () => {
    expect(closeToRightIds(['a', 'b', 'c'], 2)).toEqual([]);
    expect(closeToRightIds(['a', 'b', 'c'], 0)).toEqual(['b', 'c']);
    expect(closeToRightIds(['a', 'b', 'c'], 1)).toEqual(['c']);
  });
});

describe('closedStack cap at 25', () => {
  it('pushing 26 entries drops the oldest', () => {
    let stack: string[] = [];
    for (let i = 0; i < 26; i++) stack = pushClosed(stack, `u${i}`);
    expect(stack).toHaveLength(25);
    expect(stack[0]).toBe('u1');
    expect(stack[24]).toBe('u25');
  });
  it('exactly 25 entries keep all', () => {
    let stack: string[] = [];
    for (let i = 0; i < 25; i++) stack = pushClosed(stack, `u${i}`);
    expect(stack[0]).toBe('u0');
    expect(stack).toHaveLength(25);
  });
});
