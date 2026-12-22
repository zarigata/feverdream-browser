import { describe, it, expect } from 'vitest';
import { buildSuggestions, type SuggestionSource } from '../src/main/search';
import { fuzzyScore } from '../src/shared/url';

const empty: SuggestionSource = { history: [], bookmarks: [], openTabs: [], shortcuts: [] };

describe('search suggestions oracle 265', () => {
  it('empty / whitespace query returns no suggestions', () => {
    expect(buildSuggestions('', empty)).toEqual([]);
    expect(buildSuggestions('   ', empty)).toEqual([]);
  });

  it('top entry is the direct/search interpretation (score 10000, first)', () => {
    const out = buildSuggestions('feve', empty);
    expect(out[0]?.kind).toBe('search');
    expect(out[0]?.score).toBe(10000);
  });

  it('caps at 12 and orders descending by score', () => {
    const src: SuggestionSource = {
      ...empty,
      bookmarks: Array.from({ length: 20 }, (_, i) => ({ url: `https://example-${i}.com/alpha`, title: `alpha ${i}` })),
    };
    const out = buildSuggestions('alpha', src);
    expect(out).toHaveLength(12);
    const scores = out.map((s) => s.score ?? 0);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
  });

  it('deduplicates normalized URLs (trailing slash is the same row)', () => {
    const src: SuggestionSource = {
      ...empty,
      bookmarks: [{ url: 'https://github.com/', title: 'GH slash' }],
      shortcuts: [{ url: 'https://github.com', title: 'GH no-slash' }],
    };
    const out = buildSuggestions('github', src);
    expect(out.filter((s) => s.url.startsWith('https://github.com')).length).toBe(1);
  });

  it('rejects hostile schemes and bonus never creates a match', () => {
    const src: SuggestionSource = {
      ...empty,
      openTabs: [
        { id: 'x', url: 'javascript:alert(1)', title: 'evil' },
        { id: 'y', url: 'https://unrelated.example/abc', title: 'nope' },
      ],
      history: [{ url: 'file:///etc/passwd', title: 'local' }],
    };
    const out = buildSuggestions('xyz', src);
    expect(out.some((s) => /^(javascript|file):/i.test(s.url))).toBe(false);
    // Bonus (open-tab +400) must not surface the non-matching tab; only top + maybe host match check
    expect(out.filter((s) => s.url === 'https://unrelated.example/abc')).toHaveLength(0);
  });

  it('fuzzyScore oracle: partial subsequence 0, full subsequence >0, exact 1000', () => {
    expect(fuzzyScore('xyz', 'abxbyc')).toBe(0);
    expect(fuzzyScore('abc', 'axbxc')).toBeGreaterThan(0);
    expect(fuzzyScore('github', 'github')).toBe(1000);
    expect(fuzzyScore('', 'anything')).toBe(0);
    expect(fuzzyScore('a', 'a')).toBe(1000);
    expect(fuzzyScore('aa', 'a')).toBe(0);
    expect(fuzzyScore('GitHub', 'GITHUB')).toBe(1000);
  });
});
