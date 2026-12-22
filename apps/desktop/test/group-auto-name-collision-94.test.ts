import { describe, expect, it } from 'vitest';
import { nextGroupName } from '../src/renderer/lib/groups';

// Independent oracle: the smallest N >= 1 whose "Group N" is not already taken
// (trimmed, case-insensitive), so an auto-named group never duplicates a visible one.
function oracle(names: string[]): string {
  const taken = new Set(names.map((n) => n.trim().toLowerCase()));
  for (let n = 1; ; n++) if (!taken.has(`group ${n}`)) return `Group ${n}`;
}
function rng(seed: number) { return () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32); }

describe('auto group names never collide (variation 94)', () => {
  it('create 1,2 → delete 1 → create: the old length+1 rule repeats "Group 2"', () => {
    const groups = [{ name: 'Group 2' }];
    expect(`Group ${groups.length + 1}`).toBe('Group 2');
    expect(nextGroupName(groups)).toBe('Group 1');
  });

  it('boundaries: empty, contiguous run, gap at the start/middle/end, user names, spacing/case', () => {
    expect(nextGroupName([])).toBe('Group 1');
    expect(nextGroupName([{ name: 'Group 1' }, { name: 'Group 2' }, { name: 'Group 3' }])).toBe('Group 4');
    expect(nextGroupName([{ name: 'Group 1' }, { name: 'Group 3' }])).toBe('Group 2');
    expect(nextGroupName([{ name: 'Work' }, { name: 'Group 1' }])).toBe('Group 2');
    expect(nextGroupName([{ name: ' group 1 ' }, { name: 'GROUP 2' }])).toBe('Group 3');
    expect(nextGroupName([{ name: 'Group 01' }, { name: 'Group 1x' }])).toBe('Group 1');
  });

  it('seeded create/delete sequence (seed 94, 400 steps) matches the oracle and never duplicates', () => {
    const r = rng(94);
    let names: string[] = [];
    let oldCollisions = 0;
    for (let step = 0; step < 400; step++) {
      if (names.length && r() < 0.4) {
        names.splice(Math.floor(r() * names.length), 1);
        continue;
      }
      const name = nextGroupName(names.map((name) => ({ name })));
      expect(name).toBe(oracle(names));
      if (names.includes(`Group ${names.length + 1}`)) oldCollisions++;
      expect(names).not.toContain(name);
      names = [...names, r() < 0.15 ? `Custom ${step}` : name];
    }
    expect(oldCollisions).toBeGreaterThan(0);
  });
});
