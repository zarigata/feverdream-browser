import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadFilterLists, persistFilterLists, normalizeFilterLists } from '../src/main/filters';
import { DEFAULT_FILTER_LISTS } from '../src/shared/defaults';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
function fixture(name: string) { const d = fs.mkdtempSync(path.join(os.tmpdir(), `fd-fl306-${name}-`)); dirs.push(d); return d; }

describe('filter-list persistence seed306', () => {
  it('orphan tmp ignored; real filters.json wins; no tmp left after persist', () => {
    const dir = fixture('a');
    fs.writeFileSync(path.join(dir, 'filters.json'), JSON.stringify([{ id: DEFAULT_FILTER_LISTS[0].id, enabled: false }]));
    fs.writeFileSync(path.join(dir, 'filters.json.tmp-999-1-x'), JSON.stringify([{ id: DEFAULT_FILTER_LISTS[0].id, enabled: true }]));
    const lists = loadFilterLists(dir);
    expect(lists[0].enabled).toBe(false);
    persistFilterLists(dir, lists);
    expect(fs.readdirSync(dir).filter(n => n.includes('.tmp-'))).toEqual([]);
  });

  it('seed 306 permutation: persist in any order reloads same enabled set', () => {
    const dir = fixture('b');
    let state = 306;
    const next = () => { state = Math.imul(state, 1664525) + 1013904223 >>> 0; return state % 2; };
    const base = loadFilterLists(dir);
    const customs = ['alpha', 'beta', 'gamma'].map(id => ({ id, name: id, url: `https://${id}.example.com/l.txt`, enabled: true, default: false }));
    // Shuffle input order deterministically; reload must be identical.
    const shuffled = [...base, ...customs].sort(() => (next() ? -1 : 1));
    persistFilterLists(dir, shuffled);
    const reloaded = loadFilterLists(dir);
    expect(reloaded.map(l => l.id).sort()).toEqual([...DEFAULT_FILTER_LISTS.map(d => d.id), 'alpha', 'beta', 'gamma'].sort());
    expect(reloaded.filter(l => !l.default).every(l => l.enabled)).toBe(true);
    // Re-persist the reloaded set: stable (idempotent second restart).
    persistFilterLists(dir, reloaded);
    expect(loadFilterLists(dir)).toEqual(reloaded);
  });

  it('duplicate ids in save: last wins for defaults, first-occurrence set preserved', () => {
    const out = normalizeFilterLists([
      { id: DEFAULT_FILTER_LISTS[0].id, enabled: true },
      { id: DEFAULT_FILTER_LISTS[0].id, enabled: false },
      { id: 'dup', name: 'first', url: 'https://a.example.com/x', enabled: true },
      { id: 'dup', name: 'second', url: 'https://b.example.com/y', enabled: false },
    ]);
    expect(out[0].enabled).toBe(false);
    expect(out.filter(l => l.id === 'dup')).toHaveLength(1);
    expect(out.find(l => l.id === 'dup')).toMatchObject({ name: 'second', url: 'https://b.example.com/y', enabled: false });
  });

  it('null-prototype / hostile entries skipped without throwing', () => {
    expect(normalizeFilterLists([null, 42, 'x', [], { id: 7, url: 'https://x.example.com/' }])).toHaveLength(DEFAULT_FILTER_LISTS.length);
    expect(normalizeFilterLists(undefined)).toHaveLength(DEFAULT_FILTER_LISTS.length);
  });
});
