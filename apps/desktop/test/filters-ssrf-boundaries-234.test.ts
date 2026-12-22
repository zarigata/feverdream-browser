import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isPublicHttpsUrl, declaresOversize, MAX_LIST_BYTES, computeEngineKey, writeCachedList, countRules, listCachePath, normalizeFilterLists } from '../src/main/filters';

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-filt-')); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('isPublicHttpsUrl SSRF boundaries', () => {
  it('public https only; http, private, CGNAT, link-local, localhost, IPv6 rejected', () => {
    expect(isPublicHttpsUrl('https://example.com/list.txt')).toBe(true);
    expect(isPublicHttpsUrl('https://172.15.0.1/x')).toBe(true);
    expect(isPublicHttpsUrl('https://172.32.0.1/x')).toBe(true);
    expect(isPublicHttpsUrl('https://100.63.0.1/x')).toBe(true);
    expect(isPublicHttpsUrl('https://100.128.0.1/x')).toBe(true);
    expect(isPublicHttpsUrl('https://8.8.8.8/')).toBe(true);
    for (const bad of [
      'http://example.com/', 'https://127.0.0.1/', 'https://127.1.2.3/', 'https://10.0.0.1/',
      'https://172.16.0.1/', 'https://172.31.255.255/', 'https://192.168.1.1/',
      'https://169.254.169.254/latest', 'https://0.0.0.0/', 'https://100.64.0.1/', 'https://100.127.255.255/',
      'https://localhost/', 'https://app.localhost/', 'https://printer.local/', 'https://[::1]/', 'https://[fe80::1]/', 'https://[fd00::1]/',
      'not a url', 'https://', '',
    ]) expect(isPublicHttpsUrl(bad), bad).toBe(false);
  });

  it('declaresOversize: 25MiB-1, 25MiB, 25MiB+1; missing/NaN → false', () => {
    const h = (v: string | null) => ({ get: () => v });
    expect(declaresOversize(h(String(MAX_LIST_BYTES - 1)))).toBe(false);
    expect(declaresOversize(h(String(MAX_LIST_BYTES)))).toBe(false);
    expect(declaresOversize(h(String(MAX_LIST_BYTES + 1)))).toBe(true);
    expect(declaresOversize(h(null))).toBe(false);
    expect(declaresOversize(h('abc'))).toBe(false);
    expect(declaresOversize(undefined)).toBe(false);
  });

  it('countRules: CRLF and LF split; lone CR stays inside a line', () => {
    expect(countRules('! comment\r\n[Adblock Plus 2.0]\r\n||a.example^\n\n||b.example^\r\n')).toBe(2);
    expect(countRules('! comment\r||a.example^\r||b.example^')).toBe(1); // lone CR: one merged line
    expect(countRules('')).toBe(0);
    expect(countRules('   \n  !x\n  [x]  \n')).toBe(0);
  });

  it('normalizeFilterLists: default URL/name wins; custom SSRF dropped; enabled defaults', () => {
    const def = normalizeFilterLists([])[0];
    const merged = normalizeFilterLists([
      { id: def.id, name: 'Evil', url: 'https://evil.example/', enabled: false },
      { id: 'custom-ok', name: 'Mine', url: 'https://lists.example/ok.txt', enabled: undefined },
      { id: 'custom-bad', name: 'Bad', url: 'http://lists.example/x' },
      { id: 'custom-private', name: 'Priv', url: 'https://10.1.2.3/x' },
    ]);
    const d = merged.find((l) => l.id === def.id)!;
    expect(d.name).toBe(def.name);
    expect(d.url).toBe(def.url);
    expect(d.enabled).toBe(false);
    expect(merged.some((l) => l.id === 'custom-ok')).toBe(true);
    expect(merged.some((l) => l.id === 'custom-bad')).toBe(false);
    expect(merged.some((l) => l.id === 'custom-private')).toBe(false);
  });

  it('computeEngineKey changes on content length change, not on disabled lists', () => {
    const lists = [{ id: 'a', url: 'https://a.example/', enabled: true } as any];
    writeCachedList(dir, 'a', 'rule-1');
    const k1 = computeEngineKey(dir, lists);
    expect(computeEngineKey(dir, [{ ...lists[0], enabled: false } as any])).not.toBe(k1);
    writeCachedList(dir, 'a', 'rule-1-longer');
    expect(computeEngineKey(dir, lists)).not.toBe(k1);
    expect(listCachePath(dir, '../../evil')).toContain(path.join('lists', '.._.._evil.txt'));
  });
});
