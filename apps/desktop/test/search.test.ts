import { describe, expect, it } from 'vitest';
import { buildSuggestions } from '../src/main/search';

const empty = { history: [], bookmarks: [], openTabs: [], shortcuts: [] };

describe('buildSuggestions', () => {
  it('never suggests javascript:/file:/vbscript: rows from any source', () => {
    const out = buildSuggestions('alert', {
      history: [{ url: 'javascript:alert(1)', title: 'alert' }],
      bookmarks: [{ url: 'file:///etc/passwd', title: 'alert' }],
      openTabs: [{ id: '1', url: 'vbscript:msgbox', title: 'alert' }],
      shortcuts: [],
    }, undefined);
    expect(out.every((s) => !/^(javascript|vbscript|file):/i.test(s.url))).toBe(true);
  });
  it('keeps the search/url top entry and ranks safe matches', () => {
    const out = buildSuggestions('example.com', { ...empty, bookmarks: [{ url: 'https://example.com/', title: 'Example' }] }, undefined);
    expect(out[0].url).toBe('https://example.com');
    expect(out.filter((s) => s.url.startsWith('https://example.com'))).toHaveLength(1);
  });
  it('never surfaces rows with no fuzzy match, even for open tabs', () => {
    const out = buildSuggestions('xyz', {
      history: [{ url: 'https://example.com/docs', title: 'Docs' }],
      bookmarks: [{ url: 'https://github.com/', title: 'GitHub' }],
      openTabs: [{ id: '1', url: 'https://github.com/', title: 'GitHub' }],
      shortcuts: [],
    }, undefined);
    expect(out.map((s) => s.kind)).toEqual(['search']);
  });
  it('dedupes same page from shortcut and bookmark (trailing slash)', () => {
    const out = buildSuggestions('github', {
      ...empty,
      bookmarks: [{ url: 'https://github.com/', title: 'GitHub' }],
      shortcuts: [{ title: 'GitHub', url: 'https://github.com' }],
    }, undefined);
    expect(out.filter((s) => s.url.startsWith('https://github.com'))).toHaveLength(1);
  });
  it('returns nothing for empty query', () => {
    expect(buildSuggestions('  ', empty)).toEqual([]);
  });
});
