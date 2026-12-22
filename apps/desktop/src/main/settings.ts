import fs from 'node:fs';
import { DEFAULT_SETTINGS } from '../shared/defaults';
import type { Settings } from '../shared/types';
import { StateFile } from './state';
import type { SettingsService } from './contracts';
import { resolveDohUrl } from '../shared/doh';
import { MAX_LOCAL_DNS_TEXT } from '../shared/local-dns';

// Legacy theme ids from earlier releases map onto the six built-in themes.
// Unknown string ids are preserved so synced/custom values round-trip untouched.
const LEGACY_THEMES: Record<string, string> = {
  midnight: 'midnight-studio',
  'feverdream-default': 'midnight-studio',
  'gx-neon': 'midnight-studio',
  'neon-rift': 'midnight-studio',
  'paper-light': 'paper-editorial',
};

const THEME_IDS = new Set(['midnight-studio', 'paper-editorial', 'nord-frost', 'monokai-terminal', 'solarized-dark', 'porcelain-light']);
const DENSITIES = new Set(['compact', 'comfortable', 'spacious']);
const TAB_LAYOUTS = new Set(['horizontal', 'vertical', 'compact']);
const STARTUP_MODES = new Set(['newtab', 'restore', 'continue', 'homepage']);
const SHIELD_LEVELS = new Set(['off', 'standard', 'aggressive']);
const KNOWN_SEARCH_ENGINES = new Set(['google', 'duckduckgo', 'brave', 'bing', 'startpage']);
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function str(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function num(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function clamp(value: unknown, min: number, max: number, fallback: number, integer = false): number {
  const n = num(value, fallback);
  const bounded = Math.max(min, Math.min(max, n));
  return integer ? Math.floor(bounded) : bounded;
}

function enumStr<T extends string>(value: unknown, allowed: Set<string>, fallback: T): T {
  return typeof value === 'string' && allowed.has(value) ? (value as T) : fallback;
}

/**
 * Settings URLs may only point at web pages or internal feverdream:// pages.
 * Rejects script/data/file schemes so a tampered settings.json or synced
 * payload can never turn startup/new-tab into a local-file loader.
 */
function safePageUrl(value: unknown, fallback: string, opts: { allowEmpty?: boolean } = {}): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (!trimmed) return opts.allowEmpty ? '' : fallback;
  if (/^feverdream:\/\//i.test(trimmed)) return trimmed;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^about:blank$/i.test(trimmed)) return trimmed;
  return fallback;
}

function normalizeSettings(s: Partial<Settings>, fallback: Settings = DEFAULT_SETTINGS): Settings {
  const d = fallback;
  const rawTheme = str(s.themeId, d.themeId).trim();
  const mappedTheme = LEGACY_THEMES[rawTheme] ?? (THEME_IDS.has(rawTheme) ? rawTheme : d.themeId);
  const rawAccent = typeof s.accentColor === 'string' ? s.accentColor.trim() : '';
  // Old installs stored the brand rose as a literal custom accent alongside
  // legacy theme ids; clear it so the mapped theme's own accent applies.
  const legacyAccent = LEGACY_THEMES[rawTheme] !== undefined && rawAccent.toLowerCase() === '#ff5d8f';
  const accentColor = legacyAccent ? '' : HEX_COLOR_RE.test(rawAccent) ? rawAccent : '';

  const rawCustomSearch = str(s.customSearchUrl, d.customSearchUrl).trim();
  const customSearchUrl = /^https?:\/\/[^\s]+$/i.test(rawCustomSearch) ? rawCustomSearch : d.customSearchUrl;

  const dohProvider = resolveDohUrl(s.dohProvider) ?? d.dohProvider;

  return {
    themeId: mappedTheme,
    accentColor,
    // Bound custom CSS so a hostile/corrupt sync payload cannot ship a
    // multi-megabyte stylesheet parsed on every theme change. Trim on a
    // code-point boundary so the cap never leaves a lone UTF-16 surrogate
    // (Rust `bound_custom_css` parity).
    customCss: (() => {
      const css = str(s.customCss, d.customCss);
      if (css.length <= 100_000) return css;
      const cut = css.slice(0, 100_000);
      return cut.charCodeAt(cut.length - 1) >= 0xd800 && cut.charCodeAt(cut.length - 1) <= 0xdbff
        ? cut.slice(0, -1)
        : cut;
    })(),
    density: enumStr(s.density, DENSITIES, d.density),
    tabLayout: enumStr(s.tabLayout, TAB_LAYOUTS, d.tabLayout),
    showBookmarksBar: bool(s.showBookmarksBar, d.showBookmarksBar),
    sidebarVisible: bool(s.sidebarVisible, d.sidebarVisible),
    sidebarWidth: clamp(s.sidebarWidth, 44, 80, d.sidebarWidth),
    activeModId: typeof s.activeModId === 'string' && s.activeModId.trim() ? s.activeModId : null,
    soundsEnabled: bool(s.soundsEnabled, d.soundsEnabled),
    soundVolume: clamp(s.soundVolume, 0, 1, d.soundVolume),
    keyboardSounds: bool(s.keyboardSounds, d.keyboardSounds),
    backgroundMusic: bool(s.backgroundMusic, d.backgroundMusic),
    backgroundMusicVolume: clamp(s.backgroundMusicVolume, 0, 1, d.backgroundMusicVolume),
    searchEngineId: s.searchEngineId === 'custom' ? 'custom' : enumStr(s.searchEngineId, KNOWN_SEARCH_ENGINES, d.searchEngineId),
    customSearchUrl,
    homepage: safePageUrl(s.homepage, d.homepage),
    startupMode: enumStr(s.startupMode, STARTUP_MODES, d.startupMode),
    newTabUrl: safePageUrl(s.newTabUrl, d.newTabUrl),
    defaultShieldLevel: enumStr(s.defaultShieldLevel, SHIELD_LEVELS, d.defaultShieldLevel),
    httpsFirst: bool(s.httpsFirst, d.httpsFirst),
    dohEnabled: bool(s.dohEnabled, d.dohEnabled),
    dohProvider,
    dohStrict: bool(s.dohStrict, d.dohStrict),
    localDnsEnabled: bool(s.localDnsEnabled, d.localDnsEnabled),
    localDnsRules: str(s.localDnsRules, d.localDnsRules).slice(0, MAX_LOCAL_DNS_TEXT),
    blockThirdPartyCookies: bool(s.blockThirdPartyCookies, d.blockThirdPartyCookies),
    referrerTrimming: bool(s.referrerTrimming, d.referrerTrimming),
    fingerprintNoise: bool(s.fingerprintNoise, d.fingerprintNoise),
    askBeforePermissions: bool(s.askBeforePermissions, d.askBeforePermissions),
    sendDnt: bool(s.sendDnt, d.sendDnt),
    autoSleepMinutes: clamp(s.autoSleepMinutes, 0, 24 * 60, d.autoSleepMinutes, true),
    lowMemoryMode: bool(s.lowMemoryMode, d.lowMemoryMode),
    backgroundThrottling: bool(s.backgroundThrottling, d.backgroundThrottling),
    askDownloadLocation: bool(s.askDownloadLocation, d.askDownloadLocation),
    downloadDir: str(s.downloadDir, d.downloadDir),
    openDownloadsAutomatically: bool(s.openDownloadsAutomatically, d.openDownloadsAutomatically),
    syncEnabled: bool(s.syncEnabled, d.syncEnabled),
    syncHistory: bool(s.syncHistory, d.syncHistory),
    syncOpenTabs: bool(s.syncOpenTabs, d.syncOpenTabs),
    syncMods: bool(s.syncMods, d.syncMods),
    syncIntervalMinutes: clamp(s.syncIntervalMinutes, 0, 24 * 60, d.syncIntervalMinutes, true),
    vaultAutoLockMinutes: clamp(s.vaultAutoLockMinutes, 0, 24 * 60, d.vaultAutoLockMinutes, true),
    clearCacheOnExit: bool(s.clearCacheOnExit, d.clearCacheOnExit),
    clearHistoryOnExit: bool(s.clearHistoryOnExit, d.clearHistoryOnExit),
    spellcheck: bool(s.spellcheck, d.spellcheck),
    language: str(s.language, d.language).trim() || d.language,
    forceDark: bool(s.forceDark, d.forceDark),
  };
}

/**
 * The stored form of `value` for `key` (legacy ids mapped, URLs trimmed, numbers
 * clamped), or `undefined` when the value is rejected and would only be replaced by
 * a fallback/empty value. Rejection is detected by normalizing against two different
 * fallbacks: a valid input decides the result on its own.
 */
export function syncedSettingValue<K extends keyof Settings>(current: Settings, key: K, value: unknown): Settings[K] | undefined {
  const merged = { ...current, [key]: value } as Partial<Settings>;
  const withCurrent = normalizeSettings(merged, current)[key];
  if (JSON.stringify(withCurrent) !== JSON.stringify(normalizeSettings(merged, DEFAULT_SETTINGS)[key])) return undefined;
  const emptied = withCurrent === '' || withCurrent === null;
  const rawEmpty = value === null || (typeof value === 'string' && value.trim() === '');
  return emptied && !rawEmpty ? undefined : withCurrent;
}

/** The subset of settings Chromium needs before app ready (DoH, resolver rules, theme). */
export interface EarlySettings {
  dohEnabled: boolean;
  dohProvider: string;
  dohStrict: boolean;
  localDnsEnabled: boolean;
  localDnsRules: string;
  forceDark: boolean;
  language: string;
}

/**
 * Reads settings.json synchronously before app ready, through the same
 * normalization as the settings service so a tampered or corrupt file can't
 * apply DNS settings at boot that the UI would reject.
 */
export function readEarlySettings(file: string): EarlySettings {
  let raw: unknown = {};
  try {
    if (fs.existsSync(file)) raw = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    raw = {};
  }
  const s = normalizeSettings(raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Partial<Settings>) : {});
  return {
    dohEnabled: s.dohEnabled,
    dohProvider: s.dohProvider,
    dohStrict: s.dohStrict,
    localDnsEnabled: s.localDnsEnabled,
    localDnsRules: s.localDnsRules,
    forceDark: s.forceDark,
    language: s.language,
  };
}

export class SettingsServiceImpl implements SettingsService {
  private readonly file: StateFile<Settings>;
  private readonly listeners = new Set<(s: Settings, previous: Settings) => void>();

  constructor(filePath: string) {
    this.file = new StateFile<Settings>(filePath, { ...DEFAULT_SETTINGS }, (raw) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
      // Migration hook: keep unknown keys out, accept known keys only, then
      // normalize/validate every field so corrupt or hostile disk values can
      // never poison layout, theme or navigation state.
      const data = raw as Partial<Settings>;
      const clean: Partial<Settings> = {};
      for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) {
        if (key in data) (clean as Record<string, unknown>)[key] = data[key];
      }
      return normalizeSettings(clean);
    });
  }

  get(): Settings {
    return normalizeSettings(this.file.get());
  }

  set(patch: Partial<Settings>): Settings {
    const previous = this.get();
    const safePatch: Partial<Settings> =
      patch && typeof patch === 'object' && !Array.isArray(patch) ? patch : {};
    const next = normalizeSettings({ ...previous, ...safePatch });
    this.file.set(next);
    for (const cb of this.listeners) {
      try {
        cb(next, previous);
      } catch (err) {
        console.error('[settings] listener failed', err);
      }
    }
    return next;
  }

  reset(): Settings {
    const previous = this.get();
    const next = normalizeSettings({ ...DEFAULT_SETTINGS });
    this.file.set(next);
    for (const cb of this.listeners) {
      try {
        cb(next, previous);
      } catch (err) {
        console.error('[settings] listener failed', err);
      }
    }
    return next;
  }

  subscribe(cb: (s: Settings, previous: Settings) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }
}
