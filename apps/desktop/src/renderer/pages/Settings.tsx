import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import {
  Search,
  Palette,
  Shield,
  Lock,
  Cloud,
  Download,
  Gauge,
  Globe,
  Trash2,
  RefreshCw,
  KeyRound,
  MousePointerClick,
  Database,
  Info,
  Check,
  Puzzle,
  FolderOpen,
  FileArchive,
} from 'lucide-react';
import type { ClearBrowsingDataOptions, FilterList, InstalledExtension, Settings } from '@shared/types';
import { fd, hostPlatform } from '../lib/fd';
import { THEMES, resolveThemeId, themeDef } from '../lib/themes';
import { DOH_PROVIDERS, resolveDohUrl } from '@shared/doh';
import { fitHostResolverRules, hostResolverRulesBudget, parseLocalDnsRules } from '@shared/local-dns';
import { BackForward, InlineToast, useInlineToast } from './shared';

type TabId = 'appearance' | 'privacy' | 'shields' | 'extensions' | 'passwords' | 'sync' | 'search' | 'downloads' | 'performance' | 'advanced' | 'about';

const TABS: { id: TabId; label: string; icon: typeof Palette }[] = [
  { id: 'appearance', label: 'Appearance', icon: Palette },
  { id: 'privacy', label: 'Privacy & data', icon: Trash2 },
  { id: 'shields', label: 'Shields', icon: Shield },
  { id: 'extensions', label: 'Extensions', icon: Puzzle },
  { id: 'passwords', label: 'Passwords & vault', icon: KeyRound },
  { id: 'sync', label: 'Sync', icon: Cloud },
  { id: 'search', label: 'Search & startup', icon: Search },
  { id: 'downloads', label: 'Downloads', icon: Download },
  { id: 'performance', label: 'Performance', icon: Gauge },
  { id: 'advanced', label: 'Advanced', icon: Globe },
  { id: 'about', label: 'About', icon: Info },
];

// Internal pages load through the shell document
// (index.internal.html?url=feverdream%3A%2F%2Fsettings%23shields), so the
// logical hash lives inside the `url` param rather than location.hash.
function logicalHash(): string {
  if (location.hash.length > 1) return location.hash;
  const logical = new URLSearchParams(location.search).get('url') || '';
  const i = logical.indexOf('#');
  return i >= 0 ? logical.slice(i) : '';
}

function sectionFromLocation(): TabId | null {
  const h = logicalHash().replace(/^#/, '');
  return TABS.some((t) => t.id === h) ? (h as TabId) : null;
}

function initialSection(): TabId {
  return sectionFromLocation() ?? 'appearance';
}

const SEARCH_ENGINES: { id: string; name: string }[] = [
  { id: 'feverdream', name: 'FeverDream Search' },
  { id: 'duckduckgo', name: 'DuckDuckGo (private)' },
  { id: 'google', name: 'Google' },
  { id: 'brave', name: 'Brave Search' },
  { id: 'startpage', name: 'Startpage' },
  { id: 'bing', name: 'Bing' },
  { id: 'custom', name: 'Custom…' },
];

export function SettingsPage() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [section, setSection] = useState<TabId>(() => initialSection());
  const { toast, show } = useInlineToast();

  useEffect(() => {
    let alive = true;
    fd.settings
      .get()
      .then((s) => alive && setSettings(s))
      .catch((err) => show((err as Error).message, 'error'));
    const off = fd.settings.onChanged((s) => setSettings(s));
    return () => {
      alive = false;
      off();
    };
  }, [show]);

  useEffect(() => {
    const onHash = () => {
      const h = sectionFromLocation();
      if (h) setSection(h);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const update = async (patch: Partial<Settings>) => {
    if (!settings) return;
    setSettings({ ...settings, ...patch });
    try {
      const next = await fd.settings.set(patch);
      setSettings(next);
    } catch (err) {
      show((err as Error).message, 'error');
    }
  };

  const pick = (id: TabId) => {
    setSection(id);
    // Keep the shell document URL intact; the section lives in the hash. When the
    // logical URL carried the hash (?url=…%23shields), rewrite it there too so a
    // reload of the tab keeps the selected section.
    const params = new URLSearchParams(location.search);
    const logical = params.get('url');
    if (logical && logical.includes('#')) {
      const base = logical.split('#')[0];
      params.set('url', `${base}#${id}`);
      history.replaceState(null, '', `${location.pathname}?${params.toString()}${location.hash}`);
    } else {
      history.replaceState(null, '', `#${id}`);
    }
  };

  if (!settings) {
    return (
      <div className="page narrow">
        <BackForward />
        <div className="empty">Loading settings…</div>
      </div>
    );
  }

  return (
    <div className="page narrow">
      <div className="page-header">
        <div className="row" style={{ gap: 10 }}>
          <BackForward />
          <div>
            <h1 className="page-title">Settings</h1>
            <div className="page-sub">Everything is stored on this device. Sync is optional and end-to-end encrypted.</div>
          </div>
        </div>
      </div>

      <div className="row wrap" style={{ gap: 6, marginBottom: 18 }}>
        {TABS.map((t) => {
          const Icon = t.icon;
          return (
            <button key={t.id} className={`btn sm ${section === t.id ? 'primary' : ''}`} onClick={() => pick(t.id)}>
              <Icon size={16} strokeWidth={1.5} /> {t.label}
            </button>
          );
        })}
      </div>

      {section === 'appearance' && <AppearanceSection s={settings} update={update} show={show} />}
      {section === 'privacy' && <PrivacySection s={settings} update={update} show={show} />}
      {section === 'shields' && <ShieldsSection s={settings} update={update} show={show} />}
      {section === 'extensions' && <ExtensionsSection show={show} />}
      {section === 'passwords' && <VaultSection s={settings} update={update} show={show} />}
      {section === 'sync' && <SyncSection s={settings} update={update} show={show} />}
      {section === 'search' && <SearchSection s={settings} update={update} />}
      {section === 'downloads' && <DownloadsSettingsSection s={settings} update={update} show={show} />}
      {section === 'performance' && <PerformanceSection s={settings} update={update} show={show} />}
      {section === 'advanced' && <AdvancedSection s={settings} update={update} show={show} />}
      {section === 'about' && <AboutSection />}
      <InlineToast toast={toast} />
    </div>
  );
}

/* ------------------------------- helpers -------------------------------- */

const RowLabelContext = createContext<string | undefined>(undefined);

function Row({ label, desc, children }: { label: string; desc?: string; children: React.ReactNode }) {
  return (
    <RowLabelContext.Provider value={label}>
      <div className="panel-row" style={{ padding: '10px 0', borderBottom: '1px solid var(--fd-border)' }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 500, fontSize: 13 }}>{label}</div>
          {desc && <div className="faint" style={{ fontSize: 12, marginTop: 2, maxWidth: 460 }}>{desc}</div>}
        </div>
        <div className="row" style={{ gap: 8, flexShrink: 0 }}>
          {children}
        </div>
      </div>
    </RowLabelContext.Provider>
  );
}

function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label?: string }) {
  const rowLabel = useContext(RowLabelContext);
  return <button className={`switch ${on ? 'on' : ''}`} role="switch" aria-checked={on} aria-label={label ?? rowLabel ?? 'Toggle'} onClick={() => onChange(!on)} />;
}

function Select<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { value: T; label: string }[] }) {
  return (
    <select className="input input-sm" style={{ width: 'auto', minWidth: 140 }} value={value} onChange={(e) => onChange(e.target.value as T)}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

/* ------------------------------ appearance ------------------------------ */

function ThemePreview({ themeId }: { themeId: string }) {
  return (
    <div className="theme-preview" data-theme={themeId} aria-hidden="true">
      <div className="tp-tabstrip">
        <span className="tp-dot" />
        <span className="tp-tab" />
        <span className="tp-tab dim" />
        <span className="tp-dot" />
      </div>
      <div className="tp-toolbar">
        <span className="tp-dot" />
        <span className="tp-url" />
        <span className="tp-accent" />
      </div>
      <div className="tp-body">
        <span className="tp-line strong" />
        <span className="tp-line" style={{ width: '72%' }} />
        <div className="tp-card">
          <span className="tp-line" />
          <span className="tp-accent" />
        </div>
      </div>
    </div>
  );
}

function AppearanceSection({ s, update, show: _show }: { s: Settings; update: (p: Partial<Settings>) => Promise<void>; show?: (t: string, k?: 'info' | 'success' | 'error') => void }) {
  const currentId = resolveThemeId(s.themeId);
  const hasCustomAccent = !!s.accentColor && /^#[0-9a-fA-F]{6}$/.test(s.accentColor);
  const defaultAccent = themeDef(currentId).accent;
  return (
    <>
      <div className="section-title">Theme</div>
      <div className="card">
        <div className="theme-grid">
          {THEMES.map((t) => (
            <button
              key={t.id}
              className={`theme-card ${currentId === t.id ? 'active' : ''}`}
              onClick={() => void update({ themeId: t.id, accentColor: '' })}
              aria-pressed={currentId === t.id}
            >
              <ThemePreview themeId={t.id} />
              <div className="theme-card-name">
                <span>{t.name}</span>
                {currentId === t.id && <Check size={16} strokeWidth={1.5} style={{ color: 'var(--fd-accent-ink)' }} />}
              </div>
              <div className="theme-card-summary">{t.summary}</div>
            </button>
          ))}
        </div>
        <div className="divider" />
        <Row label="Accent color" desc="Overrides the theme's signal accent. Text contrast adjusts automatically.">
          <span className="swatch-dot" style={{ background: hasCustomAccent ? s.accentColor : 'var(--fd-accent)' }} />
          <input
            type="color"
            value={hasCustomAccent ? s.accentColor : defaultAccent}
            onChange={(e) => void update({ accentColor: e.target.value })}
            style={{ width: 44, height: 30, background: 'none', border: 0, cursor: 'pointer' }}
            aria-label="Accent color"
          />
          <button className="btn sm" disabled={!hasCustomAccent} onClick={() => void update({ accentColor: '' })}>
            Reset to theme
          </button>
        </Row>
        <Row label="Density" desc="Controls the size of tabs, toolbar and bookmarks bar.">
          <div className="segmented">
            {(['compact', 'comfortable', 'spacious'] as const).map((d) => (
              <button key={d} className={s.density === d ? 'on' : ''} onClick={() => void update({ density: d })}>
                {d[0].toUpperCase() + d.slice(1)}
              </button>
            ))}
          </div>
        </Row>
        <Row label="Show bookmarks bar">
          <Switch on={s.showBookmarksBar} onChange={(v) => void update({ showBookmarksBar: v })} />
        </Row>
        <Row label="Tab layout" desc="Compact shrinks the chrome for more page space.">
          <Select value={s.tabLayout} onChange={(v) => void update({ tabLayout: v })} options={[
            { value: 'horizontal', label: 'Horizontal' },
            { value: 'compact', label: 'Compact' },
            { value: 'vertical', label: 'Vertical rail' },
          ]} />
        </Row>
      </div>

      <div className="section-title">Sounds</div>
      <div className="card">
        <Row label="UI sound effects" desc="Clicks, tab open/close, navigation and toggles.">
          <Switch on={s.soundsEnabled} onChange={(v) => void update({ soundsEnabled: v })} />
        </Row>
        <Row label="Volume">
          <input type="range" min={0} max={1} step={0.05} value={s.soundVolume} onChange={(e) => void update({ soundVolume: Number(e.target.value) })} style={{ width: 150, accentColor: 'var(--fd-accent)' }} />
          <span className="faint mono">{Math.round(s.soundVolume * 100)}%</span>
        </Row>
        <Row label="Keyboard sounds" desc="Subtle key clicks while typing.">
          <Switch on={s.keyboardSounds} onChange={(v) => void update({ keyboardSounds: v })} />
        </Row>
        <Row label="Background ambient music" desc="Plays the active mod's music loop when available.">
          <Switch on={s.backgroundMusic} onChange={(v) => void update({ backgroundMusic: v })} />
        </Row>
        <Row label="Ambient music volume">
          <input type="range" min={0} max={1} step={0.05} value={s.backgroundMusicVolume} onChange={(e) => void update({ backgroundMusicVolume: Number(e.target.value) })} style={{ width: 150, accentColor: 'var(--fd-accent)' }} />
          <span className="faint mono">{Math.round(s.backgroundMusicVolume * 100)}%</span>
        </Row>
        <div className="faint" style={{ fontSize: 12, marginTop: 10 }}>
          Looking for themes, sounds and wallpapers? Open the <a href="feverdream://mods" onClick={(e) => { e.preventDefault(); void fd.tabs.create({ url: 'feverdream://mods' }); }}>Mods gallery</a>.
        </div>
      </div>

      <div className="section-title">Custom CSS</div>
      <div className="card">
        <div className="field">
          <label>Custom browser CSS</label>
          <textarea
            className="input mono"
            rows={5}
            spellCheck={false}
            placeholder=":root { --fd-accent: #00ffaa; }"
            value={s.customCss}
            onChange={(e) => void update({ customCss: e.target.value })}
          />
        </div>
        <div className="faint" style={{ fontSize: 12 }}>
          Applied to the browser chrome and internal pages. CSS variables like <span className="mono">--fd-accent</span>, <span className="mono">--fd-bg</span> and <span className="mono">--fd-surface</span> are available.
        </div>
      </div>
    </>
  );
}

/* -------------------------------- privacy ------------------------------- */

function PrivacySection({ s, update, show }: { s: Settings; update: (p: Partial<Settings>) => Promise<void>; show: (t: string, k?: 'info' | 'success' | 'error') => void }) {
  const [clear, setClear] = useState<ClearBrowsingDataOptions>({ cache: true, cookies: false, history: false, downloads: false, sessions: false, siteData: false });
  const [busy, setBusy] = useState(false);

  const runClear = async () => {
    setBusy(true);
    try {
      await fd.privacy.clear(clear);
      show('Browsing data cleared');
    } catch (err) {
      show((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="section-title">Clear browsing data</div>
      <div className="card">
        <div className="col" style={{ gap: 8, marginBottom: 12 }}>
          {(
            [
              ['cache', 'Cached images and files'],
              ['cookies', 'Cookies and other site data'],
              ['history', 'Browsing history'],
              ['downloads', 'Download history'],
              ['sessions', 'Active sessions (signs you out everywhere)'],
              ['siteData', 'Site storage (localStorage, indexedDB)'],
            ] as [keyof ClearBrowsingDataOptions, string][]
          ).map(([k, label]) => (
            <label key={k} className="row" style={{ gap: 8, cursor: 'pointer' }}>
              <input type="checkbox" checked={clear[k]} onChange={(e) => setClear((c) => ({ ...c, [k]: e.target.checked }))} />
              <span>{label}</span>
            </label>
          ))}
        </div>
        <button className="btn primary" disabled={busy || !Object.values(clear).some(Boolean)} onClick={() => void runClear()}>
          <Trash2 size={16} strokeWidth={1.5} /> Clear selected data
        </button>
      </div>

      <div className="section-title">On exit</div>
      <div className="card">
        <Row label="Clear cache when FeverDream closes">
          <Switch on={s.clearCacheOnExit} onChange={(v) => void update({ clearCacheOnExit: v })} />
        </Row>
        <Row label="Clear history when FeverDream closes">
          <Switch on={s.clearHistoryOnExit} onChange={(v) => void update({ clearHistoryOnExit: v })} />
        </Row>
      </div>

      <div className="section-title">Tracking protection</div>
      <div className="card">
        <Row label="HTTPS-first" desc="Always try an encrypted connection before HTTP.">
          <Switch on={s.httpsFirst} onChange={(v) => void update({ httpsFirst: v })} />
        </Row>
        <Row label="Block third-party cookies" desc="Prevents cross-site tracking via embedded resources.">
          <Switch on={s.blockThirdPartyCookies} onChange={(v) => void update({ blockThirdPartyCookies: v })} />
        </Row>
        <Row label="Trim referrer" desc="Cross-site requests only see the origin, never the full URL.">
          <Switch on={s.referrerTrimming} onChange={(v) => void update({ referrerTrimming: v })} />
        </Row>
        <Row label="Fingerprint noise" desc="Randomizes canvas/audio signals for trackers.">
          <Switch on={s.fingerprintNoise} onChange={(v) => void update({ fingerprintNoise: v })} />
        </Row>
        <Row label="Send Do Not Track">
          <Switch on={s.sendDnt} onChange={(v) => void update({ sendDnt: v })} />
        </Row>
        <Row label="Ask before granting permissions" desc="Camera, microphone, location, notifications and more.">
          <Switch on={s.askBeforePermissions} onChange={(v) => void update({ askBeforePermissions: v })} />
        </Row>
      </div>

      <div className="section-title">Secure DNS (DNS-over-HTTPS)</div>
      <div className="card">
        <Row label="Encrypt DNS queries" desc="Sends DNS lookups over HTTPS so your ISP can't see them.">
          <Switch on={s.dohEnabled} onChange={(v) => void update({ dohEnabled: v })} />
        </Row>
        {s.dohEnabled && (
          <Row label="Provider">
            <Select
              value={resolveDohUrl(s.dohProvider) ?? DOH_PROVIDERS[0].url}
              onChange={(v) => void update({ dohProvider: v })}
              options={DOH_PROVIDERS.map((p) => ({ value: p.url, label: p.label }))}
            />
          </Row>
        )}
        {s.dohEnabled && (
          <Row label="Strict mode" desc="Never fall back to your system or ISP resolver. Sites fail to load if the provider is unreachable.">
            <Switch on={s.dohStrict} onChange={(v) => void update({ dohStrict: v })} />
          </Row>
        )}
      </div>

      <LocalDnsCard s={s} update={update} />
    </>
  );
}

function LocalDnsCard({ s, update }: { s: Settings; update: (p: Partial<Settings>) => Promise<void> }) {
  const [draft, setDraft] = useState(s.localDnsRules);
  const [applied, setApplied] = useState({ enabled: s.localDnsEnabled, rules: s.localDnsRules });
  useEffect(() => setDraft(s.localDnsRules), [s.localDnsRules]);
  const parsed = useMemo(() => parseLocalDnsRules(draft), [draft]);
  const dirty = draft !== s.localDnsRules;
  const needsRestart = applied.enabled !== s.localDnsEnabled || (s.localDnsEnabled && applied.rules !== s.localDnsRules);
  const blocked = parsed.rules.filter((r) => r.target === null).length;
  const overBudget = useMemo(() => fitHostResolverRules(parsed.rules, hostResolverRulesBudget(hostPlatform() ?? 'darwin')).dropped, [parsed]);

  return (
    <>
      <div className="section-title">Local DNS</div>
      <div className="card">
        <Row label="Use built-in DNS rules" desc="Answer lookups inside FeverDream before any outside resolver: block domains or pin them to your own addresses.">
          <Switch on={s.localDnsEnabled} onChange={(v) => void update({ localDnsEnabled: v })} />
        </Row>
        {s.localDnsEnabled && (
          <div className="field">
            <label>Rules (hosts-file format)</label>
            <textarea
              className="input mono"
              rows={8}
              spellCheck={false}
              placeholder={'# block a domain and its subdomains\nblock *.tracker.example\n0.0.0.0 ads.example.com\n# pin a name to your own server\n192.168.1.10 nas.home'}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
            />
            <div className="faint" style={{ fontSize: 12 }}>
              {parsed.rules.length} rule{parsed.rules.length === 1 ? '' : 's'} ({blocked} blocked, {parsed.rules.length - blocked} mapped)
              {parsed.errors.length > 0 && ` · ${parsed.errors.length} skipped`}
            </div>
            {overBudget > 0 && (
              <div className="faint" style={{ fontSize: 12, color: 'var(--fd-danger, #ff6b6b)' }}>
                {overBudget} rule{overBudget === 1 ? '' : 's'} won't apply: the list is too long for this system. Wildcards like *.example.com cover many hosts in one rule.
              </div>
            )}
            {parsed.errors.slice(0, 5).map((e) => (
              <div key={`${e.line}-${e.reason}`} className="faint" style={{ fontSize: 12, color: 'var(--fd-danger, #ff6b6b)' }}>
                Line {e.line}: {e.reason}
              </div>
            ))}
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <button className="btn sm primary" disabled={!dirty} onClick={() => void update({ localDnsRules: draft })}>Save rules</button>
              <button className="btn sm ghost" disabled={!dirty} onClick={() => setDraft(s.localDnsRules)}>Discard</button>
            </div>
          </div>
        )}
        {needsRestart && (
          <Row label="Restart required" desc="DNS rules are loaded when FeverDream starts.">
            <button
              className="btn sm primary"
              onClick={() => {
                setApplied({ enabled: s.localDnsEnabled, rules: s.localDnsRules });
                void fd.app.relaunch();
              }}
            >
              Restart now
            </button>
          </Row>
        )}
      </div>
    </>
  );
}

/* -------------------------------- shields ------------------------------- */

function ShieldsSection({ s, update, show }: { s: Settings; update: (p: Partial<Settings>) => Promise<void>; show: (t: string, k?: 'info' | 'success' | 'error') => void }) {
  const [lists, setLists] = useState<FilterList[]>([]);
  const [loading, setLoading] = useState(true);
  const [updating, setUpdating] = useState(false);

  useEffect(() => {
    let alive = true;
    fd.shields
      .lists()
      .then((l) => alive && setLists(l))
      .catch(() => undefined)
      .finally(() => alive && setLoading(false));
    const off = fd.shields.onListsChanged((l) => setLists(l));
    return () => {
      alive = false;
      off();
    };
  }, []);

  const updateLists = async () => {
    setUpdating(true);
    try {
      const next = await fd.shields.updateLists();
      setLists(next);
      show('Filter lists updated');
    } catch (err) {
      show((err as Error).message, 'error');
    } finally {
      setUpdating(false);
    }
  };

  return (
    <>
      <div className="section-title">Default protection level</div>
      <div className="card">
        <Row label="Default shield level" desc="Used for every site you haven't customized.">
          <Select
            value={s.defaultShieldLevel}
            onChange={(v) => void update({ defaultShieldLevel: v })}
            options={[
              { value: 'standard', label: 'Standard' },
              { value: 'aggressive', label: 'Aggressive' },
              { value: 'off', label: 'Off' },
            ]}
          />
        </Row>
        <div className="faint" style={{ fontSize: 12, marginTop: 8 }}>
          Per-site overrides are managed from the shield button in the address bar.{" "}
          <button className="btn ghost sm" onClick={() => void fd.shields.resetAllSites().then(() => show('All per-site shield settings reset'))}>
            <RefreshCw size={16} strokeWidth={1.5} /> Reset all site settings
          </button>
        </div>
      </div>

      <div className="section-title">Filter lists</div>
      <div className="card">
        <div className="row between" style={{ marginBottom: 10 }}>
          <span className="muted" style={{ fontSize: 12 }}>
            Ads, trackers and annoyances are blocked using these lists (powered by adblock-rust).
          </span>
          <button className="btn sm" disabled={updating} onClick={() => void updateLists()}>
            <RefreshCw size={16} className={updating ? 'spin' : ''} /> Update lists
          </button>
        </div>
        {loading ? (
          <div className="empty">Loading lists…</div>
        ) : (
          <table className="list">
            <thead>
              <tr>
                <th>List</th>
                <th>Rules</th>
                <th>Updated</th>
                <th style={{ textAlign: 'right' }}>Enabled</th>
              </tr>
            </thead>
            <tbody>
              {lists.map((l) => (
                <tr key={l.id}>
                  <td>
                    <div style={{ fontWeight: 500 }}>{l.name}</div>
                    <div className="faint mono" style={{ fontSize: 12 }}>
                      {l.url}
                    </div>
                  </td>
                  <td className="mono">{l.ruleCount != null ? l.ruleCount.toLocaleString() : '—'}</td>
                  <td className="faint">{l.lastUpdated ? new Date(l.lastUpdated).toLocaleDateString() : 'bundled'}</td>
                  <td style={{ textAlign: 'right' }}>
                    <Switch
                      label={`Enable ${l.name}`}
                      on={l.enabled}
                      onChange={(v) => {
                        void fd.shields.setListEnabled(l.id, v).then(setLists);
                      }}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

/* ------------------------------ extensions ------------------------------ */

function ExtensionsSection({ show }: { show: (t: string, k?: 'info' | 'success' | 'error') => void }) {
  const [list, setList] = useState<InstalledExtension[]>([]);
  const [storeInput, setStoreInput] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void fd.extensions.list().then(setList);
    return fd.extensions.onChanged(setList);
  }, []);

  const run = async (task: () => Promise<{ ok: true; extension: InstalledExtension } | { ok: false; error: string } | null>) => {
    setBusy(true);
    try {
      const res = await task();
      if (!res) return;
      if (res.ok) {
        show(`Installed ${res.extension.name} ${res.extension.version}`, 'success');
        setStoreInput('');
      } else {
        show(res.error, 'error');
      }
    } catch (err) {
      show((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="section-title">Add extensions</div>
      <div className="card">
        <div className="field">
          <label htmlFor="ext-store">Chrome Web Store link or extension id</label>
          <div className="row" style={{ gap: 8 }}>
            <input
              id="ext-store"
              className="input"
              style={{ flex: 1, minWidth: 0 }}
              placeholder="https://chromewebstore.google.com/detail/…"
              value={storeInput}
              onChange={(e) => setStoreInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && storeInput.trim() && !busy) void run(() => fd.extensions.installWebStore(storeInput));
              }}
            />
            <button className="btn primary" disabled={busy || !storeInput.trim()} onClick={() => void run(() => fd.extensions.installWebStore(storeInput))}>
              {busy ? 'Installing…' : 'Install'}
            </button>
          </div>
        </div>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <button className="btn sm" disabled={busy} onClick={() => void run(() => fd.extensions.installFile())}>
            <FileArchive size={16} /> Install .crx / .zip
          </button>
          <button className="btn sm" disabled={busy} onClick={() => void run(() => fd.extensions.loadUnpacked())}>
            <FolderOpen size={16} /> Load unpacked folder
          </button>
        </div>
        <div className="faint" style={{ fontSize: 12, marginTop: 10 }}>
          Content scripts, background workers, storage and toolbar popups work. Some Chrome-only APIs (context menus, side panel) are not available yet.
        </div>
      </div>

      <div className="section-title">Installed</div>
      <div className="card">
        {list.length === 0 ? (
          <div className="empty">No extensions installed.</div>
        ) : (
          <table className="list">
            <tbody>
              {list.map((x) => (
                <tr key={x.id}>
                  <td style={{ width: 40 }}>
                    {x.icon ? <img src={x.icon} alt="" width={28} height={28} style={{ display: 'block', borderRadius: 6 }} /> : <Puzzle size={24} />}
                  </td>
                  <td style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 500 }}>
                      {x.name} <span className="faint mono" style={{ fontSize: 12 }}>{x.version}</span>
                    </div>
                    {x.description && <div className="faint" style={{ fontSize: 12, overflowWrap: 'anywhere' }}>{x.description}</div>}
                    {x.error && <div style={{ fontSize: 12, color: 'var(--fd-danger, #ff6b6b)' }}>Failed to load: {x.error}</div>}
                  </td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    <Switch label={`Enable ${x.name}`} on={x.enabled} onChange={(v) => void fd.extensions.setEnabled(x.id, v)} />
                    <button className="btn sm ghost" style={{ marginLeft: 8 }} aria-label={`Remove ${x.name}`} onClick={() => void fd.extensions.remove(x.id)}>
                      <Trash2 size={16} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

/* --------------------------------- vault -------------------------------- */

function VaultSection({ s, update, show }: { s: Settings; update: (p: Partial<Settings>) => Promise<void>; show: (t: string, k?: 'info' | 'success' | 'error') => void }) {
  const [status, setStatus] = useState<Awaited<ReturnType<typeof fd.vault.status>> | null>(null);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [recovery, setRecovery] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    fd.vault
      .status()
      .then((st) => alive && setStatus(st))
      .catch(() => undefined);
    const off = fd.vault.onChanged((st) => setStatus(st));
    return () => {
      alive = false;
      off();
    };
  }, []);

  const init = async () => {
    if (password.length < 8) return show('Use at least 8 characters', 'error');
    if (password !== confirm) return show('Passwords do not match', 'error');
    setBusy(true);
    try {
      const r = await fd.vault.init(password);
      setRecovery(r.recoveryCode);
      setPassword('');
      setConfirm('');
      show('Vault created — save your recovery code');
    } catch (err) {
      show((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="section-title">Password vault</div>
      <div className="card">
        {!status ? (
          <div className="empty">Checking vault…</div>
        ) : !status.initialized ? (
          <>
            <p className="muted" style={{ marginTop: 0 }}>
              Create a master password to encrypt saved passwords and autofill them on websites. It never leaves your device — if you forget it, only your recovery code can unlock the vault.
            </p>
            <div className="grid two">
              <div className="field">
                <label>Master password</label>
                <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
              </div>
              <div className="field">
                <label>Confirm master password</label>
                <input className="input" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" />
              </div>
            </div>
            <button className="btn primary" disabled={busy || !password || !confirm} onClick={() => void init()}>
              <Lock size={16} strokeWidth={1.5} /> Create vault
            </button>
            {recovery && (
              <div className="card" style={{ marginTop: 14, background: 'var(--fd-bg-elev2)' }}>
                <h3>Your recovery code</h3>
                <div className="mono" style={{ fontSize: 16, letterSpacing: '0.08em', wordBreak: 'break-all', userSelect: 'all' }}>
                  {recovery}
                </div>
                <p className="faint" style={{ fontSize: 12 }}>
                  Write this down and keep it somewhere safe. It is the only way to recover your vault if you forget your master password.
                </p>
                <button className="btn sm" onClick={() => void navigator.clipboard.writeText(recovery).then(() => show('Recovery code copied'))}>
                  Copy code
                </button>
              </div>
            )}
          </>
        ) : (
          <>
            <Row label="Vault status">
              <span className={`pill ${status.locked ? 'warn' : 'good'}`}>{status.locked ? 'Locked' : 'Unlocked'}</span>
              <span className="faint">{status.entryCount} saved {status.entryCount === 1 ? 'password' : 'passwords'}</span>
            </Row>
            <Row label="Auto-lock" desc="Lock the vault after a period of inactivity.">
              <Select
                value={String(status.autoLockMinutes)}
                onChange={(v) => void fd.vault.setAutoLock(Number(v)).then(() => show('Auto-lock updated'))}
                options={[
                  { value: '1', label: '1 minute' },
                  { value: '5', label: '5 minutes' },
                  { value: '10', label: '10 minutes' },
                  { value: '15', label: '15 minutes' },
                  { value: '30', label: '30 minutes' },
                  { value: '0', label: 'Never' },
                ]}
              />
            </Row>
            <Row label="Hardware-backed key" desc="Uses the OS keychain when available to protect the session key.">
              <span className={`pill ${status.keychainAvailable ? 'good' : ''}`}>{status.keychainAvailable ? 'Available' : 'Unavailable'}</span>
            </Row>
            <div className="row" style={{ marginTop: 12, gap: 8 }}>
              <button className="btn" onClick={() => void fd.tabs.create({ url: 'feverdream://passwords' })}>
                <KeyRound size={16} strokeWidth={1.5} /> Open password manager
              </button>
            </div>
          </>
        )}
        <Row label="Vault auto-lock (default)" desc="Applies to new sessions.">
          <Select
            value={String(s.vaultAutoLockMinutes)}
            onChange={(v) => void update({ vaultAutoLockMinutes: Number(v) })}
            options={[
              { value: '1', label: '1 minute' },
              { value: '5', label: '5 minutes' },
              { value: '10', label: '10 minutes' },
              { value: '15', label: '15 minutes' },
              { value: '30', label: '30 minutes' },
              { value: '0', label: 'Never' },
            ]}
          />
        </Row>
      </div>
    </>
  );
}

/* ---------------------------------- sync -------------------------------- */

function SyncSection({ s, update, show }: { s: Settings; update: (p: Partial<Settings>) => Promise<void>; show: (t: string, k?: 'info' | 'success' | 'error') => void }) {
  const [status, setStatus] = useState<Awaited<ReturnType<typeof fd.sync.status>> | null>(null);
  const [account, setAccount] = useState<{ email: string | null; name: string | null; picture: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [clientId, setClientId] = useState('');

  useEffect(() => {
    let alive = true;
    fd.sync
      .status()
      .then((st) => alive && setStatus(st))
      .catch(() => undefined);
    fd.sync
      .account()
      .then((a) => alive && setAccount(a))
      .catch(() => undefined);
    const off = fd.sync.onChanged((st) => setStatus(st));
    return () => {
      alive = false;
      off();
    };
  }, []);

  const connect = async () => {
    setBusy(true);
    try {
      if (clientId.trim()) await fd.sync.configure({ clientId: clientId.trim() });
      const st = await fd.sync.connect();
      setStatus(st);
      fd.sync.account().then(setAccount).catch(() => undefined);
      show(st.connected ? 'Connected to Google Drive' : st.lastError || 'Not connected');
    } catch (err) {
      show((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const runNow = async () => {
    setBusy(true);
    try {
      const st = await fd.sync.now();
      setStatus(st);
      show(st.lastError ? st.lastError : 'Sync complete', st.lastError ? 'error' : 'success');
    } catch (err) {
      show((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async () => {
    if (!confirm('Disconnect Google sync? Local data is kept; remote encrypted bundles can optionally be deleted.')) return;
    setBusy(true);
    try {
      const st = await fd.sync.disconnect();
      setStatus(st);
      setAccount(null);
      show('Disconnected from Google Drive');
    } catch (err) {
      show((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="section-title">Sync with Google Drive</div>
      <div className="card">
        <p className="muted" style={{ marginTop: 0 }}>
          Synchronize bookmarks, history, settings, open tabs and mods across your devices using Google Drive. Everything is encrypted on your device with your vault key before it leaves — Google only ever sees encrypted bundles in your private app data folder.
        </p>
        {!status ? (
          <div className="empty">Checking sync…</div>
        ) : status.connected ? (
          <>
            <Row label="Account">
              <div className="row" style={{ gap: 8 }}>
                {account?.picture && <img src={account.picture} alt="" width={26} height={26} style={{ borderRadius: '50%' }} />}
                <span>{account?.email || status.accountEmail || 'Connected'}</span>
              </div>
            </Row>
            <Row label="Status">
              <span className={`pill ${status.syncing ? 'accent' : status.lastError ? 'bad' : 'good'}`}>{status.syncing ? 'Syncing…' : status.lastError ? 'Error' : 'Connected'}</span>
              <span className="faint">{status.lastSyncAt ? `Last sync ${new Date(status.lastSyncAt).toLocaleString()}` : 'Not synced yet'}</span>
            </Row>
            {status.lastError && <div style={{ color: 'var(--fd-bad)', fontSize: 12, margin: '8px 0' }}>{status.lastError}</div>}
            <div className="row wrap" style={{ gap: 8, margin: '10px 0' }}>
              <button className="btn primary" disabled={busy || status.syncing} onClick={() => void runNow()}>
                <RefreshCw size={16} className={status.syncing ? 'spin' : ''} /> Sync now
              </button>
              <button className="btn danger" disabled={busy} onClick={() => void disconnect()}>
                Disconnect
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="field">
              <label>Google OAuth client ID (optional if built in)</label>
              <input className="input" placeholder="1234567890-abc.apps.googleusercontent.com" value={clientId} onChange={(e) => setClientId(e.target.value)} />
            </div>
            <button className="btn primary" disabled={busy} onClick={() => void connect()}>
              <Cloud size={16} className={busy ? 'spin' : ''} /> Connect Google Drive
            </button>
            {status.lastError && <div style={{ color: 'var(--fd-bad)', fontSize: 12, marginTop: 8 }}>{status.lastError}</div>}
          </>
        )}
      </div>

      <div className="section-title">What to sync</div>
      <div className="card">
        <Row label="Sync bookmarks, settings and passwords" desc="Always part of the encrypted bundle.">
          <span className="pill good">On</span>
        </Row>
        <Row label="Sync history">
          <Switch on={s.syncHistory} onChange={(v) => void update({ syncHistory: v })} />
        </Row>
        <Row label="Sync open tabs">
          <Switch on={s.syncOpenTabs} onChange={(v) => void update({ syncOpenTabs: v })} />
        </Row>
        <Row label="Sync mods">
          <Switch on={s.syncMods} onChange={(v) => void update({ syncMods: v })} />
        </Row>
        <Row label="Sync interval">
          <Select
            value={String(s.syncIntervalMinutes)}
            onChange={(v) => void update({ syncIntervalMinutes: Number(v) })}
            options={[
              { value: '5', label: 'Every 5 minutes' },
              { value: '15', label: 'Every 15 minutes' },
              { value: '60', label: 'Hourly' },
              { value: '0', label: 'Manual only' },
            ]}
          />
        </Row>
      </div>
    </>
  );
}

/* --------------------------------- search ------------------------------- */

function SearchSection({ s, update }: { s: Settings; update: (p: Partial<Settings>) => Promise<void> }) {
  return (
    <>
      <div className="section-title">Search engine</div>
      <div className="card">
        <Row label="Default search engine">
          <Select value={s.searchEngineId} onChange={(v) => void update({ searchEngineId: v })} options={SEARCH_ENGINES.map((e) => ({ value: e.id, label: e.name }))} />
        </Row>
        {s.searchEngineId === 'custom' && (
          <Row label="Custom search URL" desc="Use %s where the query should be inserted.">
            <input className="input input-sm" style={{ width: 320 }} value={s.customSearchUrl} onChange={(e) => void update({ customSearchUrl: e.target.value })} placeholder="https://example.com/search?q=%s" />
          </Row>
        )}
        <Row label="Homepage" desc="Loaded by the Home button.">
          <input className="input input-sm" style={{ width: 320 }} value={s.homepage} onChange={(e) => void update({ homepage: e.target.value })} placeholder="feverdream://newtab" />
        </Row>
      </div>

      <div className="section-title">On startup</div>
      <div className="card">
        <Row label="When FeverDream starts">
          <Select
            value={s.startupMode}
            onChange={(v) => void update({ startupMode: v })}
            options={[
              { value: 'newtab', label: 'Open the New Tab page' },
              { value: 'restore', label: 'Restore previous session' },
              { value: 'continue', label: 'Continue where you left off' },
              { value: 'homepage', label: 'Open my homepage' },
            ]}
          />
        </Row>
        <Row label="New tab URL">
          <input className="input input-sm" style={{ width: 320 }} value={s.newTabUrl} onChange={(e) => void update({ newTabUrl: e.target.value })} placeholder="feverdream://newtab" />
        </Row>
      </div>
    </>
  );
}

/* -------------------------------- downloads ----------------------------- */

function DownloadsSettingsSection({ s, update, show }: { s: Settings; update: (p: Partial<Settings>) => Promise<void>; show: (t: string, k?: 'info' | 'success' | 'error') => void }) {
  return (
    <>
      <div className="section-title">Downloads</div>
      <div className="card">
        <Row label="Ask where to save each file" desc="When off, files go straight to your Downloads folder.">
          <Switch on={s.askDownloadLocation} onChange={(v) => void update({ askDownloadLocation: v })} />
        </Row>
        <Row label="Download folder" desc="Leave empty to use the system Downloads folder.">
          <input className="input input-sm" style={{ width: 280 }} value={s.downloadDir} onChange={(e) => void update({ downloadDir: e.target.value })} placeholder="System default" />
          <button
            className="btn sm"
            onClick={() => {
              void fd.downloads.list().then((items) => (items.length ? show(`${items.length} downloads in your library`) : show('No downloads yet', 'info')));
            }}
          >
            <Download size={16} strokeWidth={1.5} /> View library
          </button>
        </Row>
        <Row label="Open the downloads panel automatically" desc="Shows progress when a download starts.">
          <Switch on={s.openDownloadsAutomatically} onChange={(v) => void update({ openDownloadsAutomatically: v })} />
        </Row>
      </div>
      <div className="card">
        <button className="btn" onClick={() => void fd.tabs.create({ url: 'feverdream://import' })}>
          <MousePointerClick size={16} strokeWidth={1.5} /> Import bookmarks, history and passwords from another browser
        </button>
      </div>
    </>
  );
}

/* ------------------------------- performance ---------------------------- */

function PerformanceSection({ s, update, show: _show }: { s: Settings; update: (p: Partial<Settings>) => Promise<void>; show?: (t: string, k?: 'info' | 'success' | 'error') => void }) {
  return (
    <>
      <div className="section-title">Memory & CPU saver</div>
      <div className="card">
        <Row label="Put idle tabs to sleep after" desc="Sleeping tabs release memory and reload when you click them.">
          <Select
            value={String(s.autoSleepMinutes)}
            onChange={(v) => void update({ autoSleepMinutes: Number(v) })}
            options={[
              { value: '0', label: 'Never' },
              { value: '15', label: '15 minutes' },
              { value: '30', label: '30 minutes' },
              { value: '60', label: '1 hour' },
              { value: '180', label: '3 hours' },
            ]}
          />
        </Row>
        <Row label="Low memory mode" desc="Sleeps background tabs more aggressively.">
          <Switch on={s.lowMemoryMode} onChange={(v) => void update({ lowMemoryMode: v })} />
        </Row>
        <Row label="Background throttling" desc="Reduces timers and CPU usage for hidden windows.">
          <Switch on={s.backgroundThrottling} onChange={(v) => void update({ backgroundThrottling: v })} />
        </Row>
      </div>
      <div className="card">
        <button className="btn" onClick={() => void fd.tabs.create({ url: 'feverdream://performance' })}>
          <Gauge size={16} strokeWidth={1.5} /> Open the Performance monitor
        </button>
      </div>
    </>
  );
}

/* -------------------------------- advanced ------------------------------ */

function AdvancedSection({ s, update, show: _show }: { s: Settings; update: (p: Partial<Settings>) => Promise<void>; show?: (t: string, k?: 'info' | 'success' | 'error') => void }) {
  return (
    <>
      <div className="section-title">Language & content</div>
      <div className="card">
        <Row label="Spellcheck" desc="Underlines misspelled words in text fields.">
          <Switch on={s.spellcheck} onChange={(v) => void update({ spellcheck: v })} />
        </Row>
        <Row label="Force dark mode on websites" desc="Asks Chromium to auto-darken pages that don't support dark mode.">
          <Switch on={s.forceDark} onChange={(v) => void update({ forceDark: v })} />
        </Row>
        <Row label="Language" desc="Preferred language for pages (e.g. en-US, pt-BR).">
          <input className="input input-sm" style={{ width: 120 }} value={s.language} onChange={(e) => void update({ language: e.target.value })} />
        </Row>
      </div>
      <div className="section-title">Reset</div>
      <div className="card">
        <Row label="Reset all settings" desc="Restores preferences to their defaults. Bookmarks, history and passwords are not affected.">
          <button
            className="btn danger sm"
            onClick={() => {
              if (confirm('Reset all FeverDream settings to defaults?')) void fd.settings.reset();
            }}
          >
            Reset settings
          </button>
        </Row>
      </div>
    </>
  );
}

function AboutSection() {
  const [info, setInfo] = useState<Awaited<ReturnType<typeof fd.app.info>> | null>(null);
  const [update, setUpdate] = useState<{ status: string; version?: string; error?: string; progress?: number } | null>(null);
  useEffect(() => {
    fd.app.info().then(setInfo).catch(() => undefined);
    const off = fd.app.onUpdateStatus(setUpdate);
    return off;
  }, []);
  return (
    <>
      <div className="hero-card">
        <h2>FeverDream Browser</h2>
        <div className="muted">Private, fast and deeply customizable. Built on Chromium.</div>
      </div>
      <div className="card">
        {info ? (
          <table className="list">
            <tbody>
              {[
                ['Version', info.appVersion],
                ['Electron', info.electron],
                ['Chromium', info.chrome],
                ['Node.js', info.node],
                ['V8', info.v8],
                ['Platform', `${info.platform} ${info.arch} (${info.osVersion})`],
                ['DRM (Widevine)', info.drmAvailable ? 'Available' : 'Not available'],
                ['Profile folder', info.userDataPath],
              ].map(([k, v]) => (
                <tr key={k}>
                  <td className="muted" style={{ width: 170 }}>
                    {k}
                  </td>
                  <td className="mono">{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div className="empty">Loading engine info…</div>
        )}
        <div className="divider" />
        <div className="row wrap" style={{ gap: 8 }}>
          <button
            className="btn primary"
            onClick={() => {
              void fd.app.checkUpdate();
              setUpdate({ status: 'checking' });
            }}
          >
            <RefreshCw size={16} strokeWidth={1.5} /> Check for updates
          </button>
          {update?.status === 'downloaded' && (
            <button className="btn" onClick={() => void fd.app.installUpdate()}>
              Restart & install
            </button>
          )}
          <button className="btn ghost" onClick={() => void fd.tabs.create({ url: 'feverdream://licenses' })}>
            Open-source licenses
          </button>
          <button className="btn ghost" onClick={() => void fd.app.openExternal('https://www.feverdream.dev')}>
            www.feverdream.dev
          </button>
        </div>
        {update && (
          <div className="faint" style={{ marginTop: 10, fontSize: 12 }}>
            Update status: {update.status}
            {update.version ? ` (${update.version})` : ''}
            {update.error ? ` — ${update.error}` : ''}
            {update.status === 'downloading' && typeof update.progress === 'number' ? ` — ${Math.round(update.progress)}%` : ''}
          </div>
        )}
      </div>
    </>
  );
}
