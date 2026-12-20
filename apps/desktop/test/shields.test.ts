import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FiltersEngine } from '@ghostery/adblocker';
import { Db } from '../src/main/db';
import { EventBus } from '../src/main/events';
import { SettingsServiceImpl } from '../src/main/settings';
import { ShieldsService } from '../src/main/shields';
import type { AppContext } from '../src/main/contracts';
import type { FilterList, ShieldCounters, ShieldSiteReport } from '../src/shared/types';

const FILTER_TEXT = [
  '! Title: test list',
  '[Adblock Plus 2.0]',
  '||doubleclick.net^',
  '||tracker.example^',
  '@@||example.com/allowed.js$script',
  'example.com##.ad',
].join('\n');

interface MockTab {
  id: string;
  url: string;
}

let tmp = '';
let cacheDir = '';
let db: Db;
let tabUrl = 'https://example.com/page';

function makeCtx(): AppContext {
  db = new Db(path.join(tmp, 'shields.db'));
  const settingsPath = path.join(tmp, 'settings.json');
  const settings = new SettingsServiceImpl(settingsPath);
  const bus = new EventBus();
  const tabs = {
    get: (tabId: string) => (tabId === 't1' ? { id: 't1', url: tabUrl } : null),
    list: () => [{ id: 't1', url: tabUrl } as MockTab],
    getTabWebContents: () => null,
    getTabWebContentsView: () => null,
    setMuted: vi.fn(async () => undefined),
    close: vi.fn(async () => undefined),
  };
  return { db, bus, settings, settingsPath, tabs } as unknown as AppContext;
}

function mockFetch(overrides: Record<string, string | null> = {}): { fn: typeof fetch; calls: string[] } {
  const calls: string[] = [];
  const fn = (async (input: Parameters<typeof fetch>[0]) => {
    const url = String(input);
    calls.push(url);
    if (url in overrides) {
      const value = overrides[url];
      if (value === null) throw new Error('network down');
      return { ok: true, status: 200, text: async () => value } as unknown as Response;
    }
    // First matching list gets the rules; everything else is a trivial comment.
    return { ok: true, status: 200, text: async () => `! ok ${url}\n${FILTER_TEXT}` } as unknown as Response;
  }) as typeof fetch;
  return { fn, calls };
}

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-shields-test-'));
  cacheDir = path.join(tmp, 'cache');
  tabUrl = 'https://example.com/page';
});

afterEach(() => {
  db?.close();
  db = undefined as unknown as Db;
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
});

describe('ShieldsService', () => {
  it('initializes from fetched lists, blocks ads, allows clean requests, serves cosmetics', async () => {
    const ctx = makeCtx();
    const { fn } = mockFetch();
    const svc = new ShieldsService(ctx, { cacheDir, fetchFn: fn });
    await svc.init();

    expect(svc.isInitialized()).toBe(true);
    // Filters cached on disk.
    expect(fs.existsSync(path.join(cacheDir, 'lists', 'easylist.txt'))).toBe(true);
    expect(fs.existsSync(path.join(cacheDir, 'engine.bin'))).toBe(true);
    expect(fs.existsSync(path.join(cacheDir, 'filters.json'))).toBe(true);

    // Network blocking + categorization.
    const ad = svc.shouldBlockRequest('https://doubleclick.net/ad.js', 'https://example.com/page', 'script');
    expect(ad.blocked).toBe(true);
    expect(ad.category).toBe('ads');
    expect(svc.checkNetwork('https://doubleclick.net/x', 'https://example.com/', 'image')).toBe(true);

    const tracker = svc.shouldBlockRequest('https://tracker.example/pixel.gif', 'https://example.com/', 'image');
    expect(tracker.blocked).toBe(true);
    expect(['trackers', 'ads']).toContain(tracker.category);

    expect(svc.checkNetwork('https://example.com/app.js', 'https://example.com/', 'script')).toBe(false);
    // Exception filter allows it.
    expect(svc.checkNetwork('https://example.com/allowed.js', 'https://example.com/', 'script')).toBe(false);
    // Main-frame requests are never blocked.
    expect(svc.checkNetwork('https://doubleclick.net/', 'https://doubleclick.net/', 'mainFrame')).toBe(false);
    // Unknown site (no source) is allowed.
    expect(svc.checkNetwork('https://doubleclick.net/x', '', 'script')).toBe(false);

    // Cosmetics.
    const cos = svc.cosmeticsForUrl('https://example.com/page');
    expect(cos.hostname).toBe('example.com');
    expect(cos.css).toContain('.ad');
    expect(Array.isArray(cos.scriptlets)).toBe(true);
    expect(svc.getCosmetics('https://other.example/')).toEqual({ css: '', scriptlets: [], hostname: 'other.example' });

    // Lists include rule metadata.
    const lists = svc.lists();
    expect(lists).toHaveLength(6);
    const easy = lists.find((l) => l.id === 'easylist');
    expect(easy?.ruleCount).toBeGreaterThan(0);
    expect(easy?.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(easy?.lastUpdated).toBeGreaterThan(0);

    svc.destroy();
  });

  it('loads the serialized engine from cache on the second start without network', async () => {
    const ctx1 = makeCtx();
    const first = mockFetch();
    const svc1 = new ShieldsService(ctx1, { cacheDir, fetchFn: first.fn });
    await svc1.init();
    expect(first.calls.length).toBeGreaterThan(0);
    svc1.destroy();
    db.close();

    const ctx2 = makeCtx();
    const second = mockFetch();
    const svc2 = new ShieldsService(ctx2, { cacheDir, fetchFn: second.fn });
    await svc2.init();
    expect(second.calls.length).toBe(0);
    expect(svc2.checkNetwork('https://doubleclick.net/x.js', 'https://example.com/', 'script')).toBe(true);
    expect(svc2.cosmeticsForUrl('https://example.com/').css).toContain('.ad');
    svc2.destroy();
  });

  it('falls back to cached lists when all network fetches fail', async () => {
    const ctx1 = makeCtx();
    const svc1 = new ShieldsService(ctx1, { cacheDir, fetchFn: mockFetch().fn });
    await svc1.init();
    // Force cache rebuild path (remove serialized engine) and simulate offline.
    fs.rmSync(path.join(cacheDir, 'engine.bin'), { force: true });
    svc1.destroy();
    db.close();

    const ctx2 = makeCtx();
    const offline = (async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;
    const logs: string[] = [];
    const svc2 = new ShieldsService(ctx2, { cacheDir, fetchFn: offline, log: (m) => logs.push(m) });
    await svc2.init();
    expect(svc2.checkNetwork('https://doubleclick.net/x.js', 'https://example.com/', 'script')).toBe(true);
    expect(logs.length).toBeGreaterThan(0);
    svc2.destroy();
  });

  it('never throws from init even if everything fails', async () => {
    const ctx = makeCtx();
    const failing = (async () => {
      throw new Error('no network');
    }) as unknown as typeof fetch;
    const svc = new ShieldsService(ctx, { cacheDir, fetchFn: failing, log: () => undefined });
    await expect(svc.init()).resolves.toBeUndefined();
    expect(svc.isInitialized()).toBe(true);
    // Still functional: nothing blocked, empty cosmetics.
    expect(svc.checkNetwork('https://doubleclick.net/x.js', 'https://example.com/', 'script')).toBe(false);
    expect(svc.cosmeticsForUrl('https://example.com/')).toEqual({ css: '', scriptlets: [], hostname: 'example.com' });
    svc.destroy();
  });

  it('persists per-site settings, reset, toggle and level changes', async () => {
    const ctx = makeCtx();
    const changes: { origin: string; report: ShieldSiteReport }[] = [];
    const svc = new ShieldsService(ctx, {
      cacheDir,
      fetchFn: mockFetch().fn,
      onSiteChanged: (origin, report) => changes.push({ origin, report }),
    });
    await svc.init();

    // Defaults derive from settings.
    const def = svc.siteReport('https://example.com');
    expect(def.origin).toBe('https://example.com');
    expect(def.level).toBe('standard');
    expect(def.enabled).toBe(true);
    expect(def.settings.httpsUpgrade).toBe(true);
    expect(def.settings.referrerTrimming).toBe(true);
    expect(def.settings.blockFingerprinting).toBe(false);
    expect(def.settings.blockScripts).toBe(false);
    expect(def.settings.allowlist).toBe(false);

    // Patch merges and persists.
    const updated = svc.setSite('https://example.com', { blockScripts: true, level: 'aggressive' });
    expect(updated.settings.blockScripts).toBe(true);
    expect(updated.level).toBe('aggressive');
    expect(updated.enabled).toBe(true);
    expect(changes).toHaveLength(1);
    expect(changes[0].origin).toBe('https://example.com');

    const row = ctx.db.get<{ settings: string }>('SELECT settings FROM site_shields WHERE origin = ?', 'https://example.com');
    expect(row).toBeTruthy();
    expect(JSON.parse(row!.settings).blockScripts).toBe(true);

    // New service instance reads the same DB row.
    const svcReloaded = new ShieldsService(ctx, { cacheDir, fetchFn: mockFetch().fn });
    await svcReloaded.init();
    expect(svcReloaded.siteReport('https://example.com').settings.blockScripts).toBe(true);

    // Aggressive + blockScripts blocks third-party scripts, not first-party ones.
    const scriptDecision = svc.shouldBlockRequest('https://cdn.other.test/app.js', 'https://example.com/', 'script');
    expect(scriptDecision).toEqual({ blocked: true, category: 'scripts' });
    // First-party script is not blocked by the blockScripts shortcut (and isn't on any list).
    expect(svc.shouldBlockRequest('https://example.com/app.js', 'https://example.com/', 'script').blocked).toBe(false);

    // Toggle for tab.
    const off = svc.toggleForTab('t1', false);
    expect(off?.enabled).toBe(false);
    expect(svc.isSiteEnabled('https://example.com').enabled).toBe(false);
    // Disabled site: no blocking, no cosmetics.
    expect(svc.checkNetwork('https://doubleclick.net/x.js', 'https://example.com/', 'script')).toBe(false);
    expect(svc.cosmeticsForUrl('https://example.com/').css).toBe('');
    const on = svc.toggleForTab('t1', true);
    expect(on?.enabled).toBe(true);
    expect(svc.toggleForTab('missing-tab', true)).toBeNull();

    // setLevel.
    const offLevel = svc.setLevel('https://example.com', 'off');
    expect(offLevel.level).toBe('off');
    expect(offLevel.enabled).toBe(false);
    expect(svc.checkNetwork('https://doubleclick.net/x.js', 'https://example.com/', 'script')).toBe(false);
    const aggressive = svc.setLevel('https://example.com', 'aggressive');
    expect(aggressive.level).toBe('aggressive');
    expect(aggressive.enabled).toBe(true);
    expect(aggressive.settings.blockFingerprinting).toBe(true);

    // Allowlist.
    const allow = svc.setSite('https://example.com', { allowlist: true });
    expect(allow.settings.allowlist).toBe(true);
    expect(allow.enabled).toBe(false);

    // Reset restores defaults and deletes the row.
    const reset = svc.resetSite('https://example.com');
    expect(reset.level).toBe('standard');
    expect(reset.settings.blockScripts).toBe(false);
    expect(reset.settings.allowlist).toBe(false);
    expect(
      ctx.db.get('SELECT settings FROM site_shields WHERE origin = ?', 'https://example.com'),
    ).toBeUndefined();

    // resetAllSites clears every override.
    svc.setSite('https://a.test', { blockScripts: true });
    svc.setSite('https://b.test', { level: 'off' });
    svc.resetAllSites();
    const count = ctx.db.get<{ c: number }>('SELECT COUNT(*) AS c FROM site_shields');
    expect(count?.c).toBe(0);

    svc.destroy();
    svcReloaded.destroy();
  });

  it('tracks counters in memory and persists shield_stats per origin', async () => {
    const ctx = makeCtx();
    const emitted: { tabId: string; counters: ShieldCounters }[] = [];
    const svc = new ShieldsService(ctx, {
      cacheDir,
      fetchFn: mockFetch().fn,
      onCounters: (tabId, counters) => emitted.push({ tabId, counters }),
    });
    await svc.init();

    expect(svc.countersForTab('t1')).toEqual({
      ads: 0,
      trackers: 0,
      scripts: 0,
      fingerprints: 0,
      httpsUpgrades: 0,
      total: 0,
    });

    svc.incrementCounter('t1', 'ads');
    svc.incrementCounter('t1', 'ads');
    svc.incrementCounter('t1', 'trackers');
    svc.incrementCounter('t1', 'scripts');
    const counters = svc.countersForTab('t1');
    expect(counters).toMatchObject({ ads: 2, trackers: 1, scripts: 1, total: 4 });
    expect(emitted).toHaveLength(4);
    expect(emitted[3].counters.total).toBe(4);

    // DB stats for https://example.com.
    const stat = ctx.db.get<{ blocked_total: number; ads: number; trackers: number; scripts: number }>(
      'SELECT blocked_total, ads, trackers, scripts FROM shield_stats WHERE origin = ?',
      'https://example.com',
    );
    expect(stat).toMatchObject({ blocked_total: 4, ads: 2, trackers: 1, scripts: 1 });
    expect(svc.siteReport('https://example.com').blockedCount).toBe(4);

    // Unknown tab still tracked in memory, no DB write.
    svc.incrementCounter('ghost-tab', 'fingerprints');
    expect(svc.countersForTab('ghost-tab').fingerprints).toBe(1);
    expect(svc.report('ghost-tab').total).toBe(1);

    // resetSite keeps historical stats.
    svc.resetSite('https://example.com');
    expect(svc.siteReport('https://example.com').blockedCount).toBe(4);

    svc.destroy();
  });

  it('updates filter lists, toggles list enablement and notifies onListsChanged', async () => {
    const ctx = makeCtx();
    const listChanges: FilterList[][] = [];
    let fetchCount = 0;
    const fetchFn = (async () => {
      fetchCount++;
      return { ok: true, status: 200, text: async () => `${FILTER_TEXT}\n||newads.test^` } as unknown as Response;
    }) as unknown as typeof fetch;

    const svc = new ShieldsService(ctx, {
      cacheDir,
      fetchFn,
      onListsChanged: (lists) => listChanges.push(lists),
    });
    await svc.init();
    const initFetches = fetchCount;

    const afterUpdate = await svc.updateLists();
    // 4 enabled lists re-fetched (plus possibly the scriptlet resources file).
    expect(fetchCount).toBeGreaterThanOrEqual(initFetches + 4);
    expect(afterUpdate).toHaveLength(6);
    expect(listChanges).toHaveLength(1);
    expect(svc.checkNetwork('https://newads.test/x.js', 'https://example.com/', 'script')).toBe(true);

    // Disable a list: persisted to filters.json, callback fired, rebuild scheduled.
    const toggled = svc.setListEnabled('easylist', false);
    expect(toggled.find((l) => l.id === 'easylist')?.enabled).toBe(false);
    expect(listChanges).toHaveLength(2);
    const saved = JSON.parse(fs.readFileSync(path.join(cacheDir, 'filters.json'), 'utf8')) as FilterList[];
    expect(saved.find((l) => l.id === 'easylist')?.enabled).toBe(false);

    // Wait for the async rebuild timer.
    await new Promise((r) => setTimeout(r, 30));
    // Remaining lists still contain the rules, so blocking still works.
    expect(svc.checkNetwork('https://doubleclick.net/x.js', 'https://example.com/', 'script')).toBe(true);

    // Unknown list id is a no-op.
    expect(svc.setListEnabled('does-not-exist', true)).toHaveLength(6);

    svc.destroy();
  });

  it('wires session webRequest handlers via attachSession with counter hook and header edits', async () => {
    const ctx = makeCtx();
    const svc = new ShieldsService(ctx, { cacheDir, fetchFn: mockFetch().fn });
    await svc.init();

    let onBeforeRequest: ((details: unknown, cb: (res: unknown) => void) => void) | null = null;
    let onBeforeSendHeaders: ((details: unknown, cb: (res: unknown) => void) => void) | null = null;
    let onHeadersReceived: ((details: unknown, cb: (res: unknown) => void) => void) | null = null;
    const session = {
      webRequest: {
        onBeforeRequest: (_f: unknown, l: typeof onBeforeRequest) => {
          onBeforeRequest = l;
        },
        onBeforeSendHeaders: (_f: unknown, l: typeof onBeforeSendHeaders) => {
          onBeforeSendHeaders = l;
        },
        onHeadersReceived: (_f: unknown, l: typeof onHeadersReceived) => {
          onHeadersReceived = l;
        },
      },
    } as unknown as Electron.Session;

    const hook = vi.fn();
    svc.setCounterHook(hook);
    svc.attachSession(session, 'normal');
    expect(onBeforeRequest).toBeTypeOf('function');
    expect(onBeforeSendHeaders).toBeTypeOf('function');
    expect(onHeadersReceived).toBeTypeOf('function');

    // Blocked request cancels + fires counter hook.
    const blockedCb = vi.fn();
    onBeforeRequest!(
      { url: 'https://doubleclick.net/ad.js', referrer: 'https://example.com/', resourceType: 'script', webContentsId: 42 },
      blockedCb,
    );
    expect(blockedCb).toHaveBeenCalledWith({ cancel: true });
    expect(hook).toHaveBeenCalledWith(42, 'ads');

    // Allowed request passes through.
    const okCb = vi.fn();
    onBeforeRequest!(
      { url: 'https://example.com/app.js', referrer: 'https://example.com/', resourceType: 'script', webContentsId: 42 },
      okCb,
    );
    expect(okCb).toHaveBeenCalledWith({});
    expect(hook).toHaveBeenCalledTimes(1);

    // DNT + referrer trimming headers.
    const headerCb = vi.fn();
    onBeforeSendHeaders!(
      {
        url: 'https://other.test/data',
        referrer: 'https://example.com/private/page?token=1',
        requestHeaders: { Referer: 'https://example.com/private/page?token=1', Accept: '*/*' },
      },
      headerCb,
    );
    const headerArg = headerCb.mock.calls[0][0] as { requestHeaders: Record<string, string> };
    expect(headerArg.requestHeaders['DNT']).toBe('1');
    expect(headerArg.requestHeaders['Sec-GPC']).toBe('1');
    expect(headerArg.requestHeaders['Referer']).toBe('https://example.com/');
    expect(headerArg.requestHeaders['Accept']).toBe('*/*');

    // Same-site request keeps its referer (only DNT added).
    const sameCb = vi.fn();
    onBeforeSendHeaders!(
      {
        url: 'https://www.example.com/next',
        referrer: 'https://example.com/page',
        requestHeaders: { Referer: 'https://example.com/page' },
      },
      sameCb,
    );
    const sameArg = sameCb.mock.calls[0][0] as { requestHeaders: Record<string, string> };
    expect(sameArg.requestHeaders['Referer']).toBe('https://example.com/page');

    // x-client-data header stripped.
    const respCb = vi.fn();
    onHeadersReceived!(
      { responseHeaders: { 'X-Client-Data': ['abc'], 'Content-Type': ['text/html'] } },
      respCb,
    );
    const respArg = respCb.mock.calls[0][0] as { responseHeaders: Record<string, string[]> };
    expect(respArg.responseHeaders['X-Client-Data']).toBeUndefined();
    expect(respArg.responseHeaders['Content-Type']).toEqual(['text/html']);

    // Per-site "Trim referrer" off keeps the full referer on cross-site egress.
    svc.setSite('https://example.com', { referrerTrimming: false });
    const siteCb = vi.fn();
    onBeforeSendHeaders!(
      {
        url: 'https://other.test/data',
        referrer: 'https://example.com/private/page?token=1',
        requestHeaders: { Referer: 'https://example.com/private/page?token=1', Accept: '*/*' },
      },
      siteCb,
    );
    const siteArg = siteCb.mock.calls[0][0] as { requestHeaders: Record<string, string> };
    expect(siteArg.requestHeaders['Referer']).toBe('https://example.com/private/page?token=1');
    expect(siteArg.requestHeaders['DNT']).toBe('1');

    svc.destroy();
  });

  it('can be seeded with a custom engine for direct testing', async () => {
    const ctx = makeCtx();
    const svc = new ShieldsService(ctx, { cacheDir, fetchFn: mockFetch().fn });
    svc.setEngineForTests(
      FiltersEngine.parse('||ads.test^\nexample.com##+js(set-constant, adblock, true)\nexample.com##.banner'),
    );
    const decision = svc.shouldBlockRequest('https://ads.test/x', 'https://example.com/', 'image');
    expect(decision.blocked).toBe(true);
    const cos = svc.cosmeticsForUrl('https://example.com/');
    expect(cos.css).toContain('.banner');
    // Scriptlets come through if the engine was built with resources; at minimum the key exists.
    expect(Array.isArray(cos.scriptlets)).toBe(true);
    svc.destroy();
  });
});
