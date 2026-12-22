import { describe, it, expect } from 'vitest';
import { buildSuggestions, type SuggestionSource } from '../src/main/search';

function rng(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled<T>(arr: T[], rand: () => number): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const BASE: SuggestionSource = {
  openTabs: [
    { id: 't1', url: 'https://github.com/FeveBrowser', title: 'GitHub - FeveBrowser' },
    { id: 't2', url: 'https://github.com', title: 'GitHub' },
    { id: 't3', url: 'https://example.com', title: 'Example' },
  ],
  bookmarks: [
    { url: 'https://github.com', title: 'GitHub bookmark' },
    { url: 'https://developer.mozilla.org/', title: 'MDN' },
    { url: 'https://github.com/FeveBrowser', title: 'FeveBrowser repo' },
  ],
  shortcuts: [
    { title: 'GitHub', url: 'https://github.com/' },
    { title: 'MDN Web Docs', url: 'https://developer.mozilla.org/' },
  ],
  history: [
    { url: 'https://github.com/FeveBrowser', title: 'GitHub - FeveBrowser' },
    { url: 'https://example.com', title: 'Example Domain' },
    { url: 'https://news.ycombinator.com/', title: 'Hacker News' },
    { url: 'javascript:alert(1)', title: 'Evil' },
    { url: 'file:///etc/passwd', title: 'Local file' },
  ],
};

describe('buildSuggestions permutation invariance (seed 1234)', () => {
  it('same input set in different orders yields identical output', () => {
    const rand = rng(1234);
    const baseline = buildSuggestions('github', BASE);
    for (let trial = 0; trial < 25; trial++) {
      const permuted: SuggestionSource = {
        openTabs: shuffled(BASE.openTabs, rand),
        bookmarks: shuffled(BASE.bookmarks, rand),
        shortcuts: shuffled(BASE.shortcuts, rand),
        history: shuffled(BASE.history, rand),
      };
      expect(buildSuggestions('github', permuted)).toEqual(baseline);
    }
  });

  it('invariants: capped at 12, top row is the search/url interpretation, no blocked schemes', () => {
    const out = buildSuggestions('github', BASE);
    expect(out.length).toBeLessThanOrEqual(12);
    expect(out[0].kind).toBe('search');
    expect(out[0].url).toContain('github');
    for (const s of out) {
      expect(s.url).not.toMatch(/^(javascript|vbscript|file):/i);
    }
    // Duplicate page (github.com from 4 sources) collapses to one row.
    expect(out.filter((s) => s.url.replace(/\/$/, '') === 'https://github.com').length).toBe(1);
  });

  it('empty/whitespace query returns no suggestions', () => {
    expect(buildSuggestions('', BASE)).toEqual([]);
    expect(buildSuggestions('   ', BASE)).toEqual([]);
  });

  it('direct URL query puts the url interpretation first', () => {
    const out = buildSuggestions('example.com', BASE);
    expect(out[0].kind).toBe('url');
    expect(out[0].url).toBe('https://example.com');
  });
});
