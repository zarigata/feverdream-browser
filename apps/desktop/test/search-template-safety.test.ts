import { describe, expect, it } from 'vitest';
import { searchUrlFor } from '../src/shared/url';

describe('searchUrlFor template safety', () => {
  it('replaces every %s occurrence, not just the first', () => {
    const result = searchUrlFor('cats', { searchEngineId: 'custom', customSearchUrl: 'https://s.example/?q=%s&again=%s' });
    expect(result).toBe('https://s.example/?q=cats&again=cats');
  });
  it('encodes spaces and ampersands in the query', () => {
    const result = searchUrlFor('a b&c', { searchEngineId: 'custom', customSearchUrl: 'https://s.example/?q=%s' });
    expect(result).toBe('https://s.example/?q=a%20b%26c');
  });
  it('custom template without %s appends the query', () => {
    const result = searchUrlFor('cats', { searchEngineId: 'custom', customSearchUrl: 'https://s.example/plain' });
    expect(result).toBe('https://s.example/plaincats');
  });
  it('legacy {query} placeholder is replaced', () => {
    const result = searchUrlFor('cats', { searchEngineId: 'custom', customSearchUrl: 'https://s.example/?q={query}' });
    expect(result).toBe('https://s.example/?q=cats');
  });
});
