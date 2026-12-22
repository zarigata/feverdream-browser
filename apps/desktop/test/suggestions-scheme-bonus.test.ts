import { describe, it, expect } from 'vitest';
import { buildSuggestions } from '../src/main/search';

const empty = { history: [], bookmarks: [], openTabs: [], shortcuts: [] };

describe('buildSuggestions: scheme safety and bonus isolation', () => {
  it('tampered javascript:/file: rows never surface', () => {
    const out = buildSuggestions('alert', {
      ...empty,
      bookmarks: [{ url: 'javascript:alert(1)', title: 'alert' }],
      history: [{ url: 'file:///etc/passwd', title: 'alert file' }],
    });
    expect(out.some((s) => /^javascript:/i.test(s.url))).toBe(false);
    expect(out.some((s) => /^file:/i.test(s.url))).toBe(false);
    expect(out[0].kind).toBe('search'); // only the search row remains
  });

  it('open-tab bonus (400) does not create a match for a non-matching tab', () => {
    const out = buildSuggestions('xyzzy-no-match', {
      ...empty,
      openTabs: [{ id: '1', url: 'https://unrelated.example/page', title: 'Unrelated' }],
    });
    expect(out).toHaveLength(1); // just the search row
    expect(out[0].kind).toBe('search');
  });

  it('a genuine match still ranks the open tab above bookmarks/history', () => {
    const out = buildSuggestions('github', {
      history: [{ url: 'https://github.com/hist', title: 'github history' }],
      bookmarks: [{ url: 'https://github.com/book', title: 'github bookmark' }],
      openTabs: [{ id: '1', url: 'https://github.com/tab', title: 'github tab' }],
      shortcuts: [],
    });
    const tabIdx = out.findIndex((s) => s.kind === 'open-tab');
    const bookmarkIdx = out.findIndex((s) => s.kind === 'bookmark');
    expect(tabIdx).toBeGreaterThanOrEqual(0);
    expect(bookmarkIdx).toBeGreaterThan(tabIdx);
  });

  it('duplicate URLs across kinds dedupe to one row', () => {
    const out = buildSuggestions('github', {
      history: [{ url: 'https://github.com/', title: 'github history' }],
      bookmarks: [{ url: 'https://github.com', title: 'github bookmark' }],
      openTabs: [],
      shortcuts: [],
    });
    const githubRows = out.filter((s) => s.url.startsWith('https://github.com'));
    expect(githubRows).toHaveLength(1);
  });

  it('blank query returns nothing', () => {
    expect(buildSuggestions('   ', empty)).toEqual([]);
  });
});
