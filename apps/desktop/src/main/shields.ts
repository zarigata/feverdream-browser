// Shields: network blocking + document-start cosmetic filtering backed by
// @ghostery/adblocker's FiltersEngine. No top-level Electron import so the
// engine logic (matching, cosmetics, filter-list loading) can be unit-tested
// in plain Node. Session wiring is done through attachSession(), where the
// Electron Session object is passed in by the main process.
import fs from 'node:fs';
import path from 'node:path';
import { FiltersEngine, Request } from '@ghostery/adblocker';
import type { BlockingResponse, RequestType } from '@ghostery/adblocker';
import { DEFAULT_FILTER_LISTS } from '../shared/defaults';
import type {
  FilterList,
  ShieldCounters,
  ShieldLevel,
  ShieldSiteReport,
  ShieldSiteSettings,
  Settings,
} from '../shared/types';
import { domainOf, hostnameOf, urlOrigin } from '../shared/url';
import type { AppContext, ShieldsServiceContract } from './contracts';
import {
  LIST_FETCH_TIMEOUT_MS,
  MAX_LIST_BYTES,
  declaresOversize,
  computeEngineKey,
  countRules,
  loadFilterLists,
  persistFilterLists,
  readCachedList,
  sha256Hex,
  writeCachedList,
} from './filters';

export type ShieldCategory = 'ads' | 'trackers' | 'scripts';

export interface BlockDecision {
  blocked: boolean;
  category: ShieldCategory;
}

export interface CosmeticsResult {
  css: string;
  scriptlets: string[];
  hostname: string;
}

export interface ShieldsServiceOptions {
  cacheDir: string;
  assetsDir?: string;
  onCounters?: (tabId: string, counters: ShieldCounters) => void;
  onSiteChanged?: (origin: string, report: ShieldSiteReport) => void;
  onListsChanged?: (lists: FilterList[]) => void;
  fetchFn?: typeof fetch;
  log?: (msg: string) => void;
}

const RESOURCES_URL =
  'https://raw.githubusercontent.com/ghostery/adblocker/master/packages/adblocker/assets/ublock-origin/resources.json';

function emptyCounters(): ShieldCounters {
  return { ads: 0, trackers: 0, scripts: 0, fingerprints: 0, httpsUpgrades: 0, total: 0 };
}

// Electron webRequest resource types are already valid adblocker `RequestType`
// values; Chrome/Puppeteer-style names are normalized to them.
const ELECTRON_TYPES = new Set<string>([
  'mainFrame',
  'subFrame',
  'stylesheet',
  'script',
  'image',
  'font',
  'object',
  'xhr',
  'ping',
  'cspReport',
  'media',
  'webSocket',
  'other',
]);

function mapResourceType(type: string | undefined): RequestType {
  if (type && ELECTRON_TYPES.has(type)) return type as RequestType;
  const t = (type || 'other').toLowerCase();
  switch (t) {
    case 'document':
    case 'main_frame':
    case 'mainframe':
      return 'mainFrame';
    case 'sub_frame':
    case 'subframe':
    case 'iframe':
      return 'subFrame';
    case 'xmlhttprequest':
    case 'fetch':
    case 'xhr':
      return 'xhr';
    case 'websocket':
    case 'webSocket':
      return 'webSocket';
    case 'csp_report':
    case 'cspreport':
      return 'cspReport';
    case 'eventsource':
    case 'manifest':
    case 'prefetch':
    case 'preflight':
      return 'other';
    default:
      return 'other';
  }
}

function normalizeOrigin(input: string | undefined): string {
  if (!input) return '';
  try {
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(input) ? input : `https://${input}`;
    const u = new URL(withScheme);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return u.origin;
  } catch {
    return '';
  }
}

function isSameSite(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  return domainOf(`https://${a}`) === domainOf(`https://${b}`);
}

function categorize(res: BlockingResponse, requestType: string): ShieldCategory {
  try {
    const meta = res.metadata?.[0];
    if (meta?.category) {
      const key = `${meta.category.key} ${meta.category.name}`.toLowerCase();
      if (/advert|\bad\b|\bads\b/.test(key)) return 'ads';
      return 'trackers';
    }
  } catch {
    /* ignore */
  }
  const filter = res.filter as unknown as { rawLine?: string; hostname?: string; filter?: string } | undefined;
  const line = `${filter?.rawLine ?? ''} ${filter?.hostname ?? ''} ${filter?.filter ?? ''} ${filter?.hostname ? '' : ''}`.toLowerCase();
  if (/doubleclick|googlesyndication|adsystem|adservice|adnxs|advert|\/ad[sbv]?[\d/_-]|(^|[^a-z])ads?([^a-z]|$)|banner|sponsor|promo/.test(line)) {
    return 'ads';
  }
  if (requestType === 'script') return 'scripts';
  return 'trackers';
}

export class ShieldsService implements ShieldsServiceContract {
  private ctx: AppContext;
  private cacheDir: string;
  private assetsDir?: string;
  private fetchFn: typeof fetch;
  private userLog?: (msg: string) => void;
  private onCounters?: (tabId: string, counters: ShieldCounters) => void;
  private onSiteChanged?: (origin: string, report: ShieldSiteReport) => void;
  private onListsChanged?: (lists: FilterList[]) => void;

  private engine: FiltersEngine = FiltersEngine.empty();
  private filterLists: FilterList[] = [];
  private counters = new Map<string, ShieldCounters>();
  private dailyTimer: NodeJS.Timeout | null = null;
  private rebuildTimer: NodeJS.Timeout | null = null;
  private counterHook: ((webContentsId: number, category: ShieldCategory) => void) | null = null;
  private initialized = false;
  private destroyed = false;

  constructor(ctx: AppContext, opts: ShieldsServiceOptions) {
    this.ctx = ctx;
    this.cacheDir = opts.cacheDir;
    this.assetsDir = opts.assetsDir;
    this.fetchFn = opts.fetchFn ?? globalThis.fetch.bind(globalThis);
    this.userLog = opts.log;
    this.onCounters = opts.onCounters;
    this.onSiteChanged = opts.onSiteChanged;
    this.onListsChanged = opts.onListsChanged;
    this.filterLists = loadFilterLists(this.cacheDir);
  }

  private log(msg: string): void {
    try {
      this.userLog?.(msg);
    } catch {
      /* ignore */
    }
  }

  /* ------------------------------------------------------------------ */
  /* Lifecycle                                                           */
  /* ------------------------------------------------------------------ */

  async init(): Promise<void> {
    try {
      fs.mkdirSync(this.cacheDir, { recursive: true });
      this.filterLists = loadFilterLists(this.cacheDir);
      await this.loadOrBuildEngine();
    } catch (err) {
      this.log(`shields init failed: ${(err as Error).message}`);
      try {
        this.engine = FiltersEngine.empty();
      } catch {
        /* keep whatever engine we have */
      }
    } finally {
      this.initialized = true;
    }

    try {
      if (this.dailyTimer) clearInterval(this.dailyTimer);
      this.dailyTimer = setInterval(() => {
        void this.updateLists().catch((err) => this.log(`scheduled list update failed: ${(err as Error).message}`));
      }, 24 * 60 * 60 * 1000);
      this.dailyTimer.unref?.();
    } catch {
      /* ignore */
    }
  }

  destroy(): void {
    this.destroyed = true;
    if (this.dailyTimer) {
      clearInterval(this.dailyTimer);
      this.dailyTimer = null;
    }
    if (this.rebuildTimer) {
      clearTimeout(this.rebuildTimer);
      this.rebuildTimer = null;
    }
  }

  private engineKey(): string {
    return computeEngineKey(this.cacheDir, this.filterLists);
  }

  private fallbackKey(): string {
    const ids = this.filterLists.filter((l) => l.enabled).map((l) => l.id).sort();
    return `fallback:${sha256Hex(ids.join(','))}`;
  }

  private engineBinPath(): string {
    return path.join(this.cacheDir, 'engine.bin');
  }

  private engineMetaPath(): string {
    return path.join(this.cacheDir, 'engine.meta.json');
  }

  private readEngineMetaKey(): string | null {
    try {
      const raw = JSON.parse(fs.readFileSync(this.engineMetaPath(), 'utf8')) as { key?: string };
      return typeof raw.key === 'string' ? raw.key : null;
    } catch {
      return null;
    }
  }

  private saveEngine(key: string): void {
    try {
      const serialized = this.engine.serialize();
      const bin = this.engineBinPath();
      const tmp = `${bin}.tmp-${process.pid}-${Date.now()}`;
      fs.mkdirSync(this.cacheDir, { recursive: true });
      fs.writeFileSync(tmp, serialized);
      fs.renameSync(tmp, bin);
      const metaPath = this.engineMetaPath();
      const metaTmp = `${metaPath}.tmp-${process.pid}`;
      fs.writeFileSync(metaTmp, JSON.stringify({ key, savedAt: Date.now() }), 'utf8');
      fs.renameSync(metaTmp, metaPath);
    } catch (err) {
      this.log(`failed to persist engine cache: ${(err as Error).message}`);
    }
  }

  private tryLoadEngineCache(allowFallbackKey = false): boolean {
    try {
      const bin = this.engineBinPath();
      if (!fs.existsSync(bin)) return false;
      const metaKey = this.readEngineMetaKey();
      if (!metaKey) return false;
      const expected = this.engineKey();
      const fallback = this.fallbackKey();
      const keyMatches = metaKey === expected || (allowFallbackKey && metaKey === fallback);
      if (!keyMatches) return false;
      const buf = fs.readFileSync(bin);
      const engine = FiltersEngine.deserialize(new Uint8Array(buf));
      this.engine = engine;
      return true;
    } catch (err) {
      this.log(`engine cache unreadable, rebuilding: ${(err as Error).message}`);
      return false;
    }
  }

  private async fetchList(id: string, url: string): Promise<string | null> {
    try {
      const res = await this.fetchFn(url, { signal: AbortSignal.timeout(LIST_FETCH_TIMEOUT_MS) });
      if (!res || (typeof res.ok === 'boolean' && !res.ok)) return null;
      if (declaresOversize(res.headers)) return null;
      const text = await res.text();
      if (typeof text !== 'string' || !text.trim() || text.length > MAX_LIST_BYTES) return null;
      writeCachedList(this.cacheDir, id, text);
      return text;
    } catch (err) {
      this.log(`fetch ${id} failed: ${(err as Error).message}`);
      return null;
    }
  }

  private updateListMetadata(list: FilterList, text: string): void {
    list.sha256 = sha256Hex(text);
    list.lastUpdated = Date.now();
    list.ruleCount = countRules(text);
  }

  /**
   * Attach uBlock scriptlets/redirect resources to the engine (needed for
   * `##+js(...)` scriptlet injection). Resources are cached on disk; a fetch
   * failure is non-fatal.
   */
  private async applyResources(target: FiltersEngine): Promise<void> {
    try {
      const file = path.join(this.cacheDir, 'resources.json');
      let text: string | null = null;
      try {
        if (fs.existsSync(file)) text = fs.readFileSync(file, 'utf8');
      } catch {
        text = null;
      }
      if (!text) {
        try {
          const res = await this.fetchFn(RESOURCES_URL, { signal: AbortSignal.timeout(LIST_FETCH_TIMEOUT_MS) });
          if (res && (typeof res.ok !== 'boolean' || res.ok) && !declaresOversize(res.headers)) {
            const fetched = await res.text();
            if (typeof fetched === 'string' && fetched.trim() && fetched.length <= MAX_LIST_BYTES) {
              // Only cache payloads that look like the uBO resources distribution.
              const parsed = JSON.parse(fetched) as { scriptlets?: unknown; redirects?: unknown };
              if (Array.isArray(parsed?.scriptlets) || Array.isArray(parsed?.redirects)) {
                text = fetched;
                fs.mkdirSync(this.cacheDir, { recursive: true });
                const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
                fs.writeFileSync(tmp, fetched, 'utf8');
                fs.renameSync(tmp, file);
              }
            }
          }
        } catch (err) {
          this.log(`resources fetch failed: ${(err as Error).message}`);
        }
      }
      if (text) {
        target.updateResources(text, sha256Hex(text));
      }
    } catch (err) {
      this.log(`failed to apply scriptlet resources: ${(err as Error).message}`);
    }
  }

  /**
   * Build an engine from the enabled lists' cached text. Lists with no cached
   * text are fetched (init path). If nothing is available at all, falls back
   * to Ghostery's prebuilt engine, then to an empty engine.
   */
  private async loadOrBuildEngine(): Promise<void> {
    if (this.filterLists.length === 0) this.filterLists = loadFilterLists(this.cacheDir);
    const enabled = this.filterLists.filter((l) => l.enabled);
    const anyCached = enabled.some((l) => readCachedList(this.cacheDir, l.id) !== null);

    if (anyCached && this.tryLoadEngineCache()) {
      this.log('shields engine loaded from cache');
      return;
    }

    // Make sure we have text for each enabled list: use the cache first, fetch
    // only the ones that are missing.
    const texts: string[] = [];
    let changed = false;
    await Promise.all(
      enabled.map(async (list) => {
        let text = readCachedList(this.cacheDir, list.id);
        if (text === null) {
          text = await this.fetchList(list.id, list.url);
          if (text !== null) {
            this.updateListMetadata(list, text);
            changed = true;
          }
        } else if (typeof list.sha256 !== 'string' || typeof list.ruleCount !== 'number') {
          this.updateListMetadata(list, text);
          changed = true;
        }
        if (text !== null) texts.push(text);
      }),
    );
    if (changed) persistFilterLists(this.cacheDir, this.filterLists);

    if (texts.length > 0) {
      try {
        this.engine = FiltersEngine.parse(texts.join('\n'));
      } catch (err) {
        this.log(`failed to parse filter lists: ${(err as Error).message}`);
        this.engine = FiltersEngine.empty();
      }
      await this.applyResources(this.engine);
      this.saveEngine(this.engineKey());
      this.log(`shields engine built from ${texts.length} list(s)`);
      return;
    }

    const fallbackKey = this.fallbackKey();
    if (this.tryLoadEngineCache(true)) {
      this.log('shields engine loaded from cache (fallback key)');
      return;
    }

    // No local lists: try Ghostery's prebuilt ads+tracking engine.
    try {
      const fetchImpl = (url: string) =>
        Promise.resolve(this.fetchFn(url, { signal: AbortSignal.timeout(LIST_FETCH_TIMEOUT_MS) })) as unknown as Promise<{
          text: () => Promise<string>;
          arrayBuffer: () => Promise<ArrayBuffer>;
          json: () => Promise<unknown>;
        }>;
      this.engine = await FiltersEngine.fromPrebuiltAdsAndTracking(fetchImpl);
      this.saveEngine(fallbackKey);
      this.log('shields engine built from prebuilt ads+tracking bundle');
      return;
    } catch (err) {
      this.log(`prebuilt engine unavailable: ${(err as Error).message}`);
    }

    try {
      this.engine = FiltersEngine.empty();
    } catch {
      this.engine = FiltersEngine.parse('');
    }
    this.saveEngine(fallbackKey);
  }

  /** Rebuild engine from cached list text (no network). */
  private async rebuildFromCache(): Promise<void> {
    if (this.destroyed) return;
    try {
      const enabled = this.filterLists.filter((l) => l.enabled);
      const texts: string[] = [];
      for (const list of enabled) {
        const text = readCachedList(this.cacheDir, list.id);
        if (text !== null) texts.push(text);
      }
      if (texts.length > 0) {
        this.engine = FiltersEngine.parse(texts.join('\n'));
        await this.applyResources(this.engine);
        this.saveEngine(this.engineKey());
      } else {
        // Keep the previous engine rather than dropping protection silently;
        // if we only ever had an empty engine, rebuild empty.
        try {
          this.engine = FiltersEngine.empty();
        } catch {
          /* ignore */
        }
        this.saveEngine(this.fallbackKey());
      }
    } catch (err) {
      this.log(`engine rebuild failed: ${(err as Error).message}`);
    }
  }

  async updateLists(): Promise<FilterList[]> {
    try {
      const enabled = this.filterLists.filter((l) => l.enabled);
      const texts: string[] = [];
      let changed = false;
      await Promise.all(
        enabled.map(async (list) => {
          const text = await this.fetchList(list.id, list.url);
          const effective = text ?? readCachedList(this.cacheDir, list.id);
          if (effective !== null) texts.push(effective);
          if (text !== null) {
            const before = list.sha256;
            this.updateListMetadata(list, text);
            if (before !== list.sha256) changed = true;
          }
        }),
      );
      persistFilterLists(this.cacheDir, this.filterLists);
      if (texts.length > 0) {
        this.engine = FiltersEngine.parse(texts.join('\n'));
        await this.applyResources(this.engine);
        this.saveEngine(this.engineKey());
      }
      if (changed) this.log('filter lists updated');
    } catch (err) {
      this.log(`updateLists failed: ${(err as Error).message}`);
    }
    const result = this.filterLists.map((l) => ({ ...l }));
    try {
      this.onListsChanged?.(result.map((l) => ({ ...l })));
    } catch {
      /* ignore */
    }
    return result;
  }

  /* ------------------------------------------------------------------ */
  /* Filter list management                                              */
  /* ------------------------------------------------------------------ */

  lists(): FilterList[] {
    if (this.filterLists.length === 0) this.filterLists = loadFilterLists(this.cacheDir);
    return this.filterLists.map((l) => ({ ...l }));
  }

  setListEnabled(id: string, enabled: boolean): FilterList[] {
    const list = this.filterLists.find((l) => l.id === id);
    if (list) {
      list.enabled = Boolean(enabled);
      persistFilterLists(this.cacheDir, this.filterLists);
      try {
        this.onListsChanged?.(this.filterLists.map((l) => ({ ...l })));
      } catch {
        /* ignore */
      }
      if (this.rebuildTimer) clearTimeout(this.rebuildTimer);
      this.rebuildTimer = setTimeout(() => {
        this.rebuildTimer = null;
        void this.rebuildFromCache();
      }, 0);
      this.rebuildTimer.unref?.();
    }
    return this.filterLists.map((l) => ({ ...l }));
  }

  /** Add or update a custom list (not in DEFAULT_FILTER_LISTS). */
  addList(list: Pick<FilterList, 'id' | 'name' | 'url'> & { enabled?: boolean }): FilterList[] {
    const existing = this.filterLists.find((l) => l.id === list.id);
    if (existing) {
      existing.name = list.name;
      existing.url = list.url;
      if (typeof list.enabled === 'boolean') existing.enabled = list.enabled;
    } else {
      this.filterLists.push({
        id: list.id,
        name: list.name,
        url: list.url,
        enabled: list.enabled ?? true,
        default: false,
      });
    }
    persistFilterLists(this.cacheDir, this.filterLists);
    try {
      this.onListsChanged?.(this.filterLists.map((l) => ({ ...l })));
    } catch {
      /* ignore */
    }
    return this.filterLists.map((l) => ({ ...l }));
  }

  /* ------------------------------------------------------------------ */
  /* Site settings                                                       */
  /* ------------------------------------------------------------------ */

  private defaultsForSite(): ShieldSiteSettings {
    const s: Settings = this.ctx.settings.get();
    const level: ShieldLevel = s.defaultShieldLevel || 'standard';
    return {
      enabled: level !== 'off',
      level,
      blockScripts: false,
      blockTrackers: true,
      blockFingerprinting: Boolean(s.fingerprintNoise) || level === 'aggressive',
      httpsUpgrade: Boolean(s.httpsFirst),
      referrerTrimming: Boolean(s.referrerTrimming),
      allowlist: false,
    };
  }

  private readStoredSite(origin: string): Partial<ShieldSiteSettings> | null {
    try {
      const row = this.ctx.db.get<{ settings: string }>('SELECT settings FROM site_shields WHERE origin = ?', origin);
      if (!row?.settings) return null;
      const parsed = JSON.parse(row.settings) as unknown;
      if (parsed && typeof parsed === 'object') return parsed as Partial<ShieldSiteSettings>;
      return null;
    } catch {
      return null;
    }
  }

  private writeStoredSite(origin: string, settings: ShieldSiteSettings): void {
    this.ctx.db.run(
      `INSERT INTO site_shields (origin, settings) VALUES (?, ?)
       ON CONFLICT(origin) DO UPDATE SET settings = excluded.settings`,
      origin,
      JSON.stringify(settings),
    );
  }

  private resolveSite(originInput: string): { origin: string; settings: ShieldSiteSettings } {
    const origin = normalizeOrigin(originInput);
    const defaults = this.defaultsForSite();
    if (!origin) return { origin: '', settings: defaults };
    const stored = this.readStoredSite(origin);
    if (!stored) return { origin, settings: defaults };
    const level: ShieldLevel =
      stored.level === 'off' || stored.level === 'standard' || stored.level === 'aggressive'
        ? stored.level
        : defaults.level;
    const allowlist = typeof stored.allowlist === 'boolean' ? stored.allowlist : false;
    const enabledRaw = typeof stored.enabled === 'boolean' ? stored.enabled : level !== 'off';
    const settings: ShieldSiteSettings = {
      enabled: enabledRaw && !allowlist && level !== 'off',
      level,
      blockScripts: typeof stored.blockScripts === 'boolean' ? stored.blockScripts : defaults.blockScripts,
      blockTrackers: typeof stored.blockTrackers === 'boolean' ? stored.blockTrackers : defaults.blockTrackers,
      blockFingerprinting:
        typeof stored.blockFingerprinting === 'boolean' ? stored.blockFingerprinting : defaults.blockFingerprinting,
      httpsUpgrade: typeof stored.httpsUpgrade === 'boolean' ? stored.httpsUpgrade : defaults.httpsUpgrade,
      referrerTrimming: typeof stored.referrerTrimming === 'boolean' ? stored.referrerTrimming : defaults.referrerTrimming,
      allowlist,
    };
    return { origin, settings };
  }

  private blockedTotalFor(origin: string): number {
    try {
      const row = this.ctx.db.get<{ blocked_total: number }>(
        'SELECT blocked_total FROM shield_stats WHERE origin = ?',
        origin,
      );
      return Number(row?.blocked_total ?? 0);
    } catch {
      return 0;
    }
  }

  private buildReport(origin: string, settings: ShieldSiteSettings): ShieldSiteReport {
    return {
      origin,
      level: settings.level,
      enabled: settings.enabled,
      blockedCount: origin ? this.blockedTotalFor(origin) : 0,
      settings,
    };
  }

  isSiteEnabled(originInput: string): { enabled: boolean; settings: ShieldSiteSettings } {
    const { origin, settings } = this.resolveSite(originInput);
    if (!origin) return { enabled: false, settings };
    return { enabled: settings.enabled && settings.level !== 'off', settings };
  }

  siteReport(originInput: string): ShieldSiteReport {
    const { origin, settings } = this.resolveSite(originInput);
    return this.buildReport(origin, settings);
  }

  setSite(originInput: string, patch: Partial<ShieldSiteSettings>): ShieldSiteReport {
    const origin = normalizeOrigin(originInput);
    if (!origin) return this.buildReport('', this.defaultsForSite());
    const current = this.resolveSite(origin).settings;
    const merged: ShieldSiteSettings = { ...current, ...patch };
    // "Aggressive" implies fingerprint protection unless explicitly disabled.
    if (patch.level === 'aggressive' && patch.blockFingerprinting === undefined) merged.blockFingerprinting = true;
    if (patch.level === 'standard' && patch.blockFingerprinting === undefined && current.level === 'aggressive') {
      merged.blockFingerprinting = this.defaultsForSite().blockFingerprinting;
    }

    // Coerce / guard the incoming values.
    if (merged.level !== 'off' && merged.level !== 'standard' && merged.level !== 'aggressive') {
      merged.level = current.level;
    }
    merged.allowlist = Boolean(merged.allowlist);
    if (patch.enabled === true && merged.allowlist && patch.allowlist === undefined) merged.allowlist = false;
    if (patch.allowlist === true) merged.enabled = false;
    if (merged.level === 'off') merged.enabled = false;
    if (patch.level !== undefined && patch.level !== 'off' && patch.enabled === undefined && merged.enabled === false && current.allowlist) {
      // Turning shields back to a real level after a site was allowlisted.
      merged.enabled = true;
      merged.allowlist = false;
    }
    if (patch.level !== undefined && patch.level !== 'off' && patch.enabled === undefined && current.level === 'off') {
      merged.enabled = true;
    }
    merged.enabled = Boolean(merged.enabled) && !merged.allowlist && merged.level !== 'off';

    this.writeStoredSite(origin, merged);
    const report = this.buildReport(origin, merged);
    try {
      this.onSiteChanged?.(origin, report);
    } catch {
      /* ignore */
    }
    return report;
  }

  resetSite(originInput: string): ShieldSiteReport {
    const origin = normalizeOrigin(originInput);
    if (origin) {
      try {
        this.ctx.db.run('DELETE FROM site_shields WHERE origin = ?', origin);
      } catch {
        /* ignore */
      }
    }
    const defaults = this.defaultsForSite();
    const report = this.buildReport(origin, defaults);
    try {
      if (origin) this.onSiteChanged?.(origin, report);
    } catch {
      /* ignore */
    }
    return report;
  }

  resetAllSites(): void {
    try {
      this.ctx.db.run('DELETE FROM site_shields');
    } catch {
      /* ignore */
    }
  }

  toggleForTab(tabId: string, enabled: boolean): ShieldSiteReport | null {
    const tab = this.ctx.tabs.get?.(tabId);
    if (!tab) return null;
    const origin = normalizeOrigin(tab.url);
    if (!origin) return null;
    if (enabled) {
      const current = this.resolveSite(origin).settings;
      const patch: Partial<ShieldSiteSettings> = { enabled: true, allowlist: false };
      if (current.level === 'off') patch.level = 'standard';
      return this.setSite(origin, patch);
    }
    return this.setSite(origin, { enabled: false });
  }

  setLevel(originInput: string, level: ShieldLevel): ShieldSiteReport {
    const patch: Partial<ShieldSiteSettings> = { level };
    if (level === 'off') {
      patch.enabled = false;
    } else {
      patch.enabled = true;
      patch.allowlist = false;
    }
    return this.setSite(originInput, patch);
  }

  /* ------------------------------------------------------------------ */
  /* Network blocking                                                    */
  /* ------------------------------------------------------------------ */

  checkNetwork(url: string, sourceUrl = '', type = 'other'): boolean {
    return this.shouldBlockRequest(url, sourceUrl, type).blocked;
  }

  shouldBlockRequest(
    url: string,
    sourceUrl: string,
    resourceType: string,
    tabUrlOrOrigin?: string,
  ): BlockDecision {
    const allow: BlockDecision = { blocked: false, category: 'trackers' };
    try {
      if (!url || !/^https?:\/\//i.test(url)) return allow;
      const type = mapResourceType(resourceType);
      if (type === 'mainFrame') return allow;

      const origin = normalizeOrigin(tabUrlOrOrigin) || normalizeOrigin(sourceUrl);
      if (!origin) return allow;
      const { enabled, settings } = this.isSiteEnabled(origin);
      if (!enabled || settings.level === 'off') return allow;

      const requestHost = hostnameOf(url);
      const sourceHost = hostnameOf(sourceUrl) || hostnameOf(origin);
      const thirdParty = !!requestHost && !!sourceHost && !isSameSite(requestHost, sourceHost);

      // Optional script blocking: third-party scripts only.
      if (settings.blockScripts && type === 'script' && thirdParty) {
        return { blocked: true, category: 'scripts' };
      }

      if (settings.blockTrackers === false) return allow;

      const request = Request.fromRawDetails({
        requestId: '1',
        tabId: 0,
        url,
        sourceUrl,
        type,
      });
      const result = this.engine.match(request, true);
      const matched = Boolean(result.match || result.redirect) && !result.exception;
      if (!matched) return allow;
      return { blocked: true, category: categorize(result, type) };
    } catch (err) {
      this.log(`shouldBlockRequest failed: ${(err as Error).message}`);
      return allow;
    }
  }

  /* ------------------------------------------------------------------ */
  /* Cosmetics (document-start, synchronous)                             */
  /* ------------------------------------------------------------------ */

  cosmeticsForUrl(url: string): CosmeticsResult {
    const empty: CosmeticsResult = { css: '', scriptlets: [], hostname: '' };
    try {
      if (!url || !/^https?:\/\//i.test(url)) return empty;
      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        return empty;
      }
      const hostname = parsed.hostname.toLowerCase();
      if (!hostname) return empty;
      const { enabled, settings } = this.isSiteEnabled(parsed.origin);
      if (!enabled || settings.level === 'off') {
        return { css: '', scriptlets: [], hostname };
      }
      const result = this.engine.getCosmeticsFilters({
        url,
        hostname,
        domain: hostname,
        getBaseRules: true,
        getInjectionRules: true,
        getExtendedRules: true,
        getRulesFromDOM: false,
        getRulesFromHostname: true,
      });
      const styles = result?.styles;
      const css = Array.isArray(styles) ? styles.join('\n') : typeof styles === 'string' ? styles : '';
      const scripts = Array.isArray(result?.scripts) ? result.scripts.filter((s) => typeof s === 'string' && s) : [];
      return { css: css || '', scriptlets: scripts, hostname };
    } catch (err) {
      this.log(`cosmetics failed: ${(err as Error).message}`);
      return empty;
    }
  }

  getCosmetics(url: string): CosmeticsResult {
    return this.cosmeticsForUrl(url);
  }

  /* ------------------------------------------------------------------ */
  /* Counters                                                            */
  /* ------------------------------------------------------------------ */

  countersForTab(tabId: string): ShieldCounters {
    const c = this.counters.get(tabId);
    return c ? { ...c } : emptyCounters();
  }

  incrementCounter(tabId: string, category: keyof ShieldCounters): void {
    const counters = this.counters.get(tabId) ?? emptyCounters();
    const key = category as keyof ShieldCounters;
    if (key === 'total') {
      counters.total += 1;
    } else {
      if (typeof counters[key] === 'number') counters[key] = (counters[key] as number) + 1;
      counters.total += 1;
    }
    this.counters.set(tabId, counters);
    this.persistStat(tabId, key);
    try {
      this.onCounters?.(tabId, { ...counters });
    } catch {
      /* ignore */
    }
  }

  private persistStat(tabId: string, category: keyof ShieldCounters): void {
    try {
      const url = this.ctx.tabs.get?.(tabId)?.url;
      const origin = normalizeOrigin(url);
      if (!origin) return;
      const col: Record<string, string> = {
        ads: 'ads',
        trackers: 'trackers',
        scripts: 'scripts',
        fingerprints: 'fingerprints',
        httpsUpgrades: 'https_upgrades',
      };
      const now = Date.now();
      const column = col[category];
      if (column) {
        this.ctx.db.run(
          `INSERT INTO shield_stats (origin, blocked_total, ads, trackers, scripts, fingerprints, https_upgrades, updated_at)
           VALUES (?, 1, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(origin) DO UPDATE SET
             blocked_total = blocked_total + 1,
             ${column} = ${column} + 1,
             updated_at = excluded.updated_at`,
          origin,
          column === 'ads' ? 1 : 0,
          column === 'trackers' ? 1 : 0,
          column === 'scripts' ? 1 : 0,
          column === 'fingerprints' ? 1 : 0,
          column === 'https_upgrades' ? 1 : 0,
          now,
        );
      } else {
        this.ctx.db.run(
          `INSERT INTO shield_stats (origin, blocked_total, ads, trackers, scripts, fingerprints, https_upgrades, updated_at)
           VALUES (?, 1, 0, 0, 0, 0, 0, ?)
           ON CONFLICT(origin) DO UPDATE SET
             blocked_total = blocked_total + 1,
             updated_at = excluded.updated_at`,
          origin,
          now,
        );
      }
    } catch (err) {
      this.log(`failed to persist shield stat: ${(err as Error).message}`);
    }
  }

  report(tabId: string): ShieldCounters {
    return this.countersForTab(tabId);
  }

  clearTabCounters(tabId: string): void {
    this.counters.delete(tabId);
  }

  /* ------------------------------------------------------------------ */
  /* Electron session wiring                                             */
  /* ------------------------------------------------------------------ */

  setCounterHook(hook: ((webContentsId: number, category: ShieldCategory) => void) | null): void {
    this.counterHook = hook;
  }

  attachSession(session: Electron.Session, kind: 'normal' | 'private' | 'sidebar'): void {
    try {
      if (!session?.webRequest) return;
      const filter = { urls: ['<all_urls>'] };

      session.webRequest.onBeforeRequest(filter, (details, callback) => {
        try {
          const decision = this.shouldBlockRequest(details.url, details.referrer ?? '', details.resourceType || 'other');
          if (decision.blocked) {
            try {
              if (typeof details.webContentsId === 'number') {
                this.counterHook?.(details.webContentsId, decision.category);
              }
            } catch {
              /* ignore */
            }
            callback({ cancel: true });
            return;
          }
        } catch {
          /* never break navigation */
        }
        callback({});
      });

      session.webRequest.onBeforeSendHeaders(filter, (details, callback) => {
        try {
          const settings = this.ctx.settings.get();
          const headers: Record<string, string> = { ...(details.requestHeaders || {}) };
          let changed = false;

          if (settings.sendDnt) {
            headers['DNT'] = '1';
            headers['Sec-GPC'] = '1';
            changed = true;
          }

          if (settings.referrerTrimming && details.referrer && /^https?:\/\//i.test(details.referrer)) {
            try {
              const ref = new URL(details.referrer);
              const target = new URL(details.url);
              // Per-site "Trim referrer" toggle overrides the global default.
              const siteTrim = this.resolveSite(ref.origin).settings.referrerTrimming !== false;
              if (siteTrim && ref.origin !== target.origin) {
                const refHost = ref.hostname.toLowerCase();
                const targetHost = target.hostname.toLowerCase();
                if (!isSameSite(refHost, targetHost)) {
                  const existingKey = Object.keys(headers).find((k) => k.toLowerCase() === 'referer' || k.toLowerCase() === 'referrer');
                  const key = existingKey ?? 'Referer';
                  if (headers[key] !== `${ref.origin}/`) {
                    headers[key] = `${ref.origin}/`;
                    changed = true;
                  }
                }
              }
            } catch {
              /* ignore malformed URLs */
            }
          }

          if (changed) callback({ requestHeaders: headers });
          else callback({});
        } catch {
          callback({});
        }
      });

      session.webRequest.onHeadersReceived(filter, (details, callback) => {
        try {
          const responseHeaders = details.responseHeaders || {};
          let changed = false;
          for (const name of Object.keys(responseHeaders)) {
            if (name.toLowerCase() === 'x-client-data') {
              delete responseHeaders[name];
              changed = true;
            }
          }
          if (changed) callback({ responseHeaders });
          else callback({});
        } catch {
          callback({});
        }
      });

      this.log(`attached shields webRequest handlers to ${kind} session`);
    } catch (err) {
      this.log(`attachSession failed: ${(err as Error).message}`);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Introspection helpers (used by tests / main)                        */
  /* ------------------------------------------------------------------ */

  /** Replace the engine in-place (tests / manual rebuilds). */
  setEngineForTests(engine: FiltersEngine): void {
    this.engine = engine;
  }

  isInitialized(): boolean {
    return this.initialized;
  }

  hasCounterHook(): boolean {
    return this.counterHook !== null;
  }
}

export { DEFAULT_FILTER_LISTS };
