import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadFilterLists, persistFilterLists, normalizeFilterLists, countRules, declaresOversize } from '../src/main/filters';
import { DEFAULT_FILTER_LISTS } from '../src/shared/defaults';

let dir: string;
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('filter-list persistence 276', () => {
  it('fresh dir → defaults only, all enabled as defined', () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-fl276-'));
    const lists = loadFilterLists(dir);
    expect(lists.map((l) => l.id)).toEqual(DEFAULT_FILTER_LISTS.map((d) => d.id));
    expect(lists.every((l) => l.default)).toBe(true);
  });

  it('persist → restart round-trip preserves disabled + custom https list', () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-fl276b-'));
    const base = loadFilterLists(dir);
    const custom = { id: 'mine', name: 'Mine', url: 'https://example.com/list.txt', enabled: true, default: false };
    persistFilterLists(dir, [{ ...base[0], enabled: false }, ...base.slice(1), custom]);
    const reloaded = loadFilterLists(dir);
    expect(reloaded[0].enabled).toBe(false);
    expect(reloaded.find((l) => l.id === 'mine')).toMatchObject({ url: 'https://example.com/list.txt', default: false });
  });

  it('corrupt filters.json → defaults, no throw; torn array → defaults', () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-fl276c-'));
    fs.writeFileSync(path.join(dir, 'filters.json'), '{"broken":');
    expect(loadFilterLists(dir).map((l) => l.id)).toEqual(DEFAULT_FILTER_LISTS.map((d) => d.id));
    fs.writeFileSync(path.join(dir, 'filters.json'), '"just a string"');
    expect(loadFilterLists(dir)).toHaveLength(DEFAULT_FILTER_LISTS.length);
  });

  it('normalize: saved default URL/name always overridden; SSRF custom URLs dropped', () => {
    const out = normalizeFilterLists([
      { id: DEFAULT_FILTER_LISTS[0].id, name: 'Evil', url: 'https://evil.test/x', enabled: false },
      { id: 'loop', name: 'Loop', url: 'https://127.0.0.1/list', enabled: true },
      { id: 'http', name: 'Http', url: 'http://example.com/list', enabled: true },
      { id: 'good', name: 'Good', url: 'https://lists.example.com/a.txt', enabled: false },
    ]);
    expect(out[0]).toMatchObject({ name: DEFAULT_FILTER_LISTS[0].name, url: DEFAULT_FILTER_LISTS[0].url, enabled: false });
    expect(out.some((l) => l.id === 'loop' || l.id === 'http')).toBe(false);
    expect(out.find((l) => l.id === 'good')).toMatchObject({ enabled: false, default: false });
  });

  it('countRules / declaresOversize boundaries', () => {
    expect(countRules('! comment\n\n[Adblock Plus 2.0]\n||ads.example^\n*.tracker.js')).toBe(2);
    expect(countRules('\r\n\r\n')).toBe(0);
    const headers = { get: (n: string) => (n === 'content-length' ? '26214400' : null) };
    expect(declaresOversize(headers)).toBe(false); // exactly MAX is not oversize (strict >)
    expect(declaresOversize({ get: () => '26214401' })).toBe(true);
    expect(declaresOversize({ get: () => '26214399' })).toBe(false);
    expect(declaresOversize({ get: () => 'NaN' })).toBe(false);
    expect(declaresOversize(undefined)).toBe(false);
  });
});
