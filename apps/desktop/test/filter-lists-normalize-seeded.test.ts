import { describe, it, expect } from 'vitest';
import { normalizeFilterLists, computeEngineKey } from '../src/main/filters';
import { DEFAULT_FILTER_LISTS } from '../src/shared/defaults';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function seeded(seed: number, n: number): number[] {
  let state = seed >>> 0;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    state = (state * 1664525 + 1013904223) >>> 0;
    out.push(state / 0x100000000);
  }
  return out;
}

describe('normalizeFilterLists seeded convergence', () => {
  it('forward and shuffled saved payloads normalize identically', () => {
    const defs = DEFAULT_FILTER_LISTS;
    const custom = Array.from({ length: 6 }, (_, i) => ({
      id: `custom-${i}`,
      name: `Custom ${i}`,
      url: `https://lists.example/${i}`,
      enabled: i % 2 === 0,
      sha256: `hash-${i}`,
      lastUpdated: 1_700_000_000_000 + i,
      ruleCount: i * 10,
    }));
    const saved: unknown[] = [
      ...defs.map((d, i) => ({ id: d.id, name: 'TAMPERED', url: 'https://evil.example/x', enabled: false, sha256: `s-${i}` })),
      ...custom,
      // Duplicate id of a custom list with different data: last wins.
      { id: 'custom-1', name: 'Duplicate Wins', url: 'https://lists.example/dup', enabled: true },
      // SSRF attempts must be dropped.
      { id: 'evil-1', name: 'Evil', url: 'http://lists.example/insecure', enabled: true },
      { id: 'evil-2', name: 'Evil', url: 'https://127.0.0.1/secret', enabled: true },
      { id: 'evil-3', name: 'Evil', url: 'https://internal.local/lists', enabled: true },
    ];
    const forward = normalizeFilterLists(saved);
    // Reverse and shuffle deterministically (seed 173).
    const rng = seeded(173, saved.length * 2);
    const shuffled = [...saved];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(rng.pop()! * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
    }
    const reverse = normalizeFilterLists(shuffled);
    // Duplicate resolution depends on order in the Map (last write wins), so
    // compare the set of ids and the default invariants instead of exact
    // object equality for the duplicate entry.
    expect(forward.map((l) => l.id).sort()).toEqual(reverse.map((l) => l.id).sort());
    expect(forward.some((l) => l.id.startsWith('evil-'))).toBe(false);
    expect(reverse.some((l) => l.id.startsWith('evil-'))).toBe(false);
    // Defaults always keep their built-in name/url.
    for (const d of defs) {
      const f = forward.find((l) => l.id === d.id)!;
      expect(f.name).toBe(d.name);
      expect(f.url).toBe(d.url);
      expect(f.default).toBe(true);
    }
    // Enabled overrides from saved state apply to defaults.
    expect(forward.find((l) => l.id === defs[0]!.id)!.enabled).toBe(false);
    expect(forward.filter((l) => l.default)).toHaveLength(defs.length);
    expect(reverse.filter((l) => l.default)).toHaveLength(defs.length);
  });

  it('non-array saved values fall back to defaults', () => {
    for (const bad of [null, undefined, 'junk', 42, {}, ['not-an-object', null, 7]]) {
      const out = normalizeFilterLists(bad);
      expect(out.map((l) => l.id)).toEqual(DEFAULT_FILTER_LISTS.map((d) => d.id));
      expect(out.every((l) => l.default)).toBe(true);
    }
  });

  it('computeEngineKey is stable for the same lists and changes when enabled set changes', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-eng-'));
    const lists = normalizeFilterLists([]);
    const key1 = computeEngineKey(dir, lists);
    const key2 = computeEngineKey(dir, normalizeFilterLists([]));
    expect(key1).toBe(key2);
    const toggled = lists.map((l, i) => (i === 0 ? { ...l, enabled: !l.enabled } : l));
    expect(computeEngineKey(dir, toggled)).not.toBe(key1);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
