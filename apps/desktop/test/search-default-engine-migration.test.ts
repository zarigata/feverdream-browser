import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SettingsServiceImpl } from '../src/main/settings';
import { DEFAULT_SEARCH_ENGINES } from '../src/shared/defaults';
import { resolveAddress, searchUrlFor } from '../src/shared/url';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
function open(saved: Record<string, unknown> | null) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-eng-'));
  dirs.push(dir);
  const file = path.join(dir, 'settings.json');
  if (saved) fs.writeFileSync(file, JSON.stringify(saved));
  return new SettingsServiceImpl(file);
}

describe('default search engine: the dead feverdream.dev/search endpoint is gone (variation 82)', () => {
  it('fresh install searches on DuckDuckGo', () => {
    const s = open(null).get();
    expect(s.searchEngineId).toBe('duckduckgo');
    expect(resolveAddress('how to bake bread', { ...s })).toEqual({ url: 'https://duckduckgo.com/?q=how%20to%20bake%20bread', isSearch: true });
  });

  it('a profile saved with the removed engine is migrated; other choices and custom are kept', () => {
    expect(open({ searchEngineId: 'feverdream' }).get().searchEngineId).toBe('duckduckgo');
    for (const id of ['google', 'brave', 'bing', 'startpage', 'duckduckgo']) expect(open({ searchEngineId: id }).get().searchEngineId).toBe(id);
    const custom = open({ searchEngineId: 'custom', customSearchUrl: 'https://search.example/?q=%s' }).get();
    expect(searchUrlFor('x y', custom)).toBe('https://search.example/?q=x%20y');
  });

  it('no built-in engine points at feverdream.dev', () => {
    expect(DEFAULT_SEARCH_ENGINES.filter((e) => /feverdream\.dev/.test(e.searchUrl + (e.suggestUrl ?? '')))).toEqual([]);
  });
});
