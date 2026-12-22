import { describe, it, expect } from 'vitest';
import { buildSuggestions } from '../src/main/search';
import type { SuggestionSource } from '../src/main/search';

// Query "alpha" appears as a prefix of every "alphaNN" bookmark, so all
// 11 match with equal score; the search row itself takes the top slot.
function sources(count: number): SuggestionSource {
  return {
    history: [],
    bookmarks: Array.from({ length: count }, (_, i) => ({
      url: `https://alpha${i}.example/`,
      title: `Alpha ${i}`,
    })),
    openTabs: [],
    shortcuts: [],
  };
}

describe('buildSuggestions cap at 12 (boundary -1, 0, +1)', () => {
  it('11 bookmarks + search row = exactly 12 (at cap)', () => {
    const out = buildSuggestions('alpha', sources(11));
    expect(out).toHaveLength(12);
    expect(out[0]?.kind).toBe('search');
    expect(out[0]?.score).toBe(10000);
  });

  it('12 bookmarks + search row = capped at 12 (one above cap drops the lowest)', () => {
    const out = buildSuggestions('alpha', sources(12));
    expect(out).toHaveLength(12);
    expect(out[0]?.kind).toBe('search');
  });

  it('10 bookmarks + search row = 11 (one below cap)', () => {
    expect(buildSuggestions('alpha', sources(10))).toHaveLength(11);
  });

  it('empty and whitespace-only queries return no suggestions', () => {
    expect(buildSuggestions('', sources(20))).toEqual([]);
    expect(buildSuggestions('   ', sources(20))).toEqual([]);
  });

  it('cap counts after dedupe: duplicate bookmark URLs collapse before slicing', () => {
    const src = sources(20);
    src.bookmarks[0]!.url = 'https://alpha.example/';
    src.bookmarks[1]!.url = 'https://alpha.example/'; // same normalized key
    const out = buildSuggestions('alpha', src);
    expect(out).toHaveLength(12);
    expect(new Set(out.map((s) => s.url)).size).toBe(out.length);
  });

  it('open-tab bonus never creates a match without a fuzzy hit', () => {
    const src: SuggestionSource = {
      history: [],
      bookmarks: [],
      openTabs: [{ id: 't1', url: 'https://zzz.example/', title: 'Zzz' }],
      shortcuts: [],
    };
    const out = buildSuggestions('alpha', src);
    expect(out).toHaveLength(1); // only the search row
    expect(out[0]?.kind).toBe('search');
  });
});
