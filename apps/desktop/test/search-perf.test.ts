import { describe, expect, it } from 'vitest';
import { searchUrlFor } from '../src/shared/url';

describe('searchUrlFor workload', () => {
  it('placeholder-less custom template appends the encoded query', () => {
    expect(searchUrlFor('hello world', { searchEngineId: 'custom', customSearchUrl: 'https://s.example/find?q=' })).toBe('https://s.example/find?q=hello%20world');
  });
  it('custom template with %s replaces all occurrences', () => {
    expect(searchUrlFor('x', { searchEngineId: 'custom', customSearchUrl: 'https://s.example/?q=%s&again=%s' })).toBe('https://s.example/?q=x&again=x');
  });
  it('unknown engine id falls back to feverdream', () => {
    expect(searchUrlFor('q', { searchEngineId: 'nope' } as Parameters<typeof searchUrlFor>[1])).toContain('feverdream.dev');
  });
  it('10k calls stay sub-100ms (baseline guard)', () => {
    const t0 = performance.now();
    for (let i = 0; i < 10_000; i++) searchUrlFor(`query ${i}`, { searchEngineId: 'google' } as Parameters<typeof searchUrlFor>[1]);
    expect(performance.now() - t0).toBeLessThan(100);
  });
});
