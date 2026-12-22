import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadFilterLists, persistFilterLists } from '../src/main/filters';
import { DEFAULT_FILTER_LISTS } from '../src/shared/defaults';

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-filt254-')); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('filter list persistence 254', () => {
  it('missing file returns defaults', () => {
    expect(loadFilterLists(dir)).toHaveLength(DEFAULT_FILTER_LISTS.length);
  });

  it('corrupt JSON / non-array fall back to defaults', () => {
    fs.writeFileSync(path.join(dir, 'filters.json'), '{not json');
    expect(loadFilterLists(dir)).toHaveLength(DEFAULT_FILTER_LISTS.length);
    fs.writeFileSync(path.join(dir, 'filters.json'), '{"id":"x"}');
    expect(loadFilterLists(dir)).toHaveLength(DEFAULT_FILTER_LISTS.length);
    fs.writeFileSync(path.join(dir, 'filters.json'), 'null');
    expect(loadFilterLists(dir)).toHaveLength(DEFAULT_FILTER_LISTS.length);
  });

  it('saved default keeps enabled flag but URL/name always from defaults', () => {
    const def = DEFAULT_FILTER_LISTS[0];
    fs.writeFileSync(path.join(dir, 'filters.json'), JSON.stringify([{ id: def.id, enabled: false, url: 'https://evil.example/', name: 'Evil', sha256: 'abc' }]));
    const loaded = loadFilterLists(dir);
    const entry = loaded.find((l) => l.id === def.id)!;
    expect(entry.enabled).toBe(false);
    expect(entry.url).toBe(def.url);
    expect(entry.name).toBe(def.name);
    expect(entry.sha256).toBe('abc');
  });

  it('custom https list kept; http / private-IP / .local dropped', () => {
    fs.writeFileSync(path.join(dir, 'filters.json'), JSON.stringify([
      { id: 'good', name: 'Good', url: 'https://lists.example/x.txt', enabled: true },
      { id: 'http', name: 'Http', url: 'http://lists.example/x.txt' },
      { id: 'priv', name: 'Priv', url: 'https://10.0.0.1/x.txt' },
      { id: 'local', name: 'Local', url: 'https://intranet.local/x.txt' },
    ]));
    const ids = loadFilterLists(dir).map((l) => l.id);
    expect(ids).toContain('good');
    expect(ids).not.toContain('http');
    expect(ids).not.toContain('priv');
    expect(ids).not.toContain('local');
  });

  it('persist then load round-trips; orphan tmp does not break load', () => {
    const loaded = loadFilterLists(dir);
    persistFilterLists(dir, loaded.map((l, i) => (i === 0 ? { ...l, enabled: false } : l)));
    fs.writeFileSync(path.join(dir, 'filters.json.tmp-999-1'), 'garbage');
    expect(loadFilterLists(dir)[0].enabled).toBe(false);
  });
});
