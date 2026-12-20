import { useEffect, useState } from 'react';
import { ExternalLink, Info, Shield, Keyboard, Upload, Scale, AlertTriangle, CheckCircle2, Globe, Loader2 } from 'lucide-react';
import { fd } from '../lib/fd';
import { BackForward, InlineToast, useInlineToast } from './shared';

export function AboutPage() {
  const [info, setInfo] = useState<Awaited<ReturnType<typeof fd.app.info>> | null>(null);
  useEffect(() => {
    fd.app.info().then(setInfo).catch(() => undefined);
  }, []);
  return (
    <div className="page narrow">
      <div className="page-header">
        <div className="row" style={{ gap: 10 }}>
          <BackForward />
          <div>
            <h1 className="page-title">About FeverDream</h1>
            <div className="page-sub">A lightweight, private and deeply customizable browser</div>
          </div>
        </div>
      </div>
      <div className="hero-card">
        <h2>FeverDream Browser</h2>
        <p className="muted">
          Built on Chromium with Electron, Brave's adblock-rust engine under the hood for Shields, zero-knowledge end-to-end encrypted sync to your own Google Drive, Opera GX-style themes and sounds, a Media Hub with a floating mini player, and full Widevine DRM playback.
        </p>
        <div className="row wrap" style={{ gap: 8 }}>
          <button className="btn primary" onClick={() => void fd.app.openExternal('https://www.feverdream.dev')}>
            <ExternalLink size={16} strokeWidth={1.5} /> www.feverdream.dev
          </button>
          <button className="btn" onClick={() => void fd.app.openExternal('https://www.feverdream.dev/docs')}>
            Documentation
          </button>
        </div>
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
                ['Platform', `${info.platform} ${info.arch}`],
                ['OS', info.osVersion],
                ['Widevine DRM', info.drmAvailable ? 'Available' : 'Not available in this build'],
                ['Profile folder', info.userDataPath],
              ].map(([k, v]) => (
                <tr key={k}>
                  <td className="muted" style={{ width: 180 }}>
                    {k}
                  </td>
                  <td className="mono" style={{ userSelect: 'text' }}>
                    {v}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div className="empty">Loading…</div>
        )}
        <div className="divider" />
        <div className="row wrap" style={{ gap: 8 }}>
          <button className="btn sm" onClick={() => void fd.tabs.create({ url: 'feverdream://licenses' })}>
            <Scale size={16} strokeWidth={1.5} /> Open-source licenses
          </button>
          <button className="btn sm" onClick={() => void fd.tabs.create({ url: 'feverdream://shortcuts' })}>
            <Keyboard size={16} strokeWidth={1.5} /> Keyboard shortcuts
          </button>
          <button className="btn sm" onClick={() => void fd.tabs.create({ url: 'feverdream://privacy' })}>
            <Shield size={16} strokeWidth={1.5} /> Privacy & data
          </button>
        </div>
      </div>
    </div>
  );
}

export function PrivacyPage() {
  return (
    <div className="page narrow">
      <div className="page-header">
        <div className="row" style={{ gap: 10 }}>
          <BackForward />
          <div>
            <h1 className="page-title">Privacy & data</h1>
            <div className="page-sub">What FeverDream stores, where it lives, and how it's protected</div>
          </div>
        </div>
      </div>
      {[
        {
          title: 'Your data stays on your device',
          body: 'History, bookmarks, downloads, settings, tab sessions, permissions and per-site shield settings are stored in a local SQLite database in your FeverDream profile folder. FeverDream has no servers and receives no telemetry.',
        },
        {
          title: 'Shields',
          body: 'Network requests are filtered locally by the adblock-rust engine using filter lists you choose. Blocked counters are kept locally. Per-site settings are stored locally and may sync (encrypted) if you enable sync.',
        },
        {
          title: 'Passwords are zero-knowledge',
          body: 'Your vault is encrypted with Argon2id and AES-256-GCM using a key derived from your master password. Neither FeverDream nor Google can decrypt it. Autofill happens locally through a hardened preload bridge.',
        },
        {
          title: 'Optional encrypted sync',
          body: 'If you connect Google Drive, FeverDream uses the non-sensitive drive.appdata scope and only reads/writes its own private app folder. All sync bundles are encrypted on-device with keys derived from your master password; Google only sees opaque ciphertext files.',
        },
        {
          title: 'Private windows',
          body: 'Pages opened in private windows are not written to history, downloads history, or session restore. Private windows use in-memory sessions that are discarded when the window closes.',
        },
        {
          title: 'Permissions',
          body: 'Camera, microphone, location, notifications and other permissions always ask first by default, and every grant or denial can be reviewed and revoked in Settings → Privacy.',
        },
        {
          title: 'Open source',
          body: 'FeverDream is open source. Inspect the code, report issues and contribute at github.com/feverdream/feverdream.',
        },
      ].map((s) => (
        <div key={s.title} className="card">
          <h3>{s.title}</h3>
          <p className="muted" style={{ margin: 0 }}>
            {s.body}
          </p>
        </div>
      ))}
    </div>
  );
}

const SHORTCUTS: { group: string; items: [string, string][] }[] = [
  {
    group: 'Tabs & windows',
    items: [
      ['Ctrl/⌘ + T', 'New tab'],
      ['Ctrl/⌘ + W', 'Close current tab'],
      ['Ctrl/⌘ + Shift + T', 'Reopen last closed tab'],
      ['Ctrl/⌘ + Tab / Ctrl/⌘ + Shift + Tab', 'Next / previous tab'],
      ['Ctrl/⌘ + N', 'New window'],
      ['Ctrl/⌘ + Shift + N', 'New private window'],
      ['Ctrl/⌘ + Shift + B', 'Toggle sidebar rail'],
    ],
  },
  {
    group: 'Navigation',
    items: [
      ['Ctrl/⌘ + L', 'Focus address bar'],
      ['Alt + Left / Alt + Right', 'Back / forward'],
      ['Ctrl/⌘ + R', 'Reload page'],
      ['Ctrl/⌘ + Shift + R', 'Force reload (ignore cache)'],
      ['Ctrl/⌘ + K', 'Open command palette'],
      ['Ctrl/⌘ + F', 'Find in page'],
      ['F3 / Shift + F3', 'Find next / previous match'],
      ['Ctrl/⌘ + + / - / 0', 'Zoom in / out / reset'],
    ],
  },
  {
    group: 'Privacy & tools',
    items: [
      ['Ctrl/⌘ + D', 'Bookmark current page'],
      ['Ctrl/⌘ + Y', 'Open history'],
      ['Ctrl/⌘ + Shift + J', 'Open downloads'],
      ['Ctrl/⌘ + Shift + O', 'Open bookmarks manager'],
      ['Ctrl/⌘ + ,', 'Open settings'],
      ['Ctrl/⌘ + Shift + Alt + I', 'Toggle browser chrome DevTools'],
      ['Ctrl/⌘ + Alt + I', 'Toggle page DevTools'],
    ],
  },
];

export function ShortcutsPage() {
  return (
    <div className="page narrow">
      <div className="page-header">
        <div className="row" style={{ gap: 10 }}>
          <BackForward />
          <div>
            <h1 className="page-title">Keyboard shortcuts</h1>
            <div className="page-sub">Move around FeverDream without leaving the keyboard</div>
          </div>
        </div>
      </div>
      {SHORTCUTS.map((g) => (
        <div key={g.group} className="card">
          <h3>{g.group}</h3>
          <table className="list">
            <tbody>
              {g.items.map(([keys, action]) => (
                <tr key={keys}>
                  <td style={{ width: 280 }}>
                    <span className="kbd">{keys}</span>
                  </td>
                  <td>{action}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}

export function ImportPage() {
  const [browsers, setBrowsers] = useState<Awaited<ReturnType<typeof fd.import.detect>> | null>(null);
  const [selected, setSelected] = useState<string>('');
  const [opts, setOpts] = useState({ passwords: true, bookmarks: true, history: true });
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Awaited<ReturnType<typeof fd.import.run>> | null>(null);
  const { toast, show } = useInlineToast();

  useEffect(() => {
    fd.import
      .detect()
      .then((b) => {
        setBrowsers(b);
        if (b.length) setSelected(b[0].id);
      })
      .catch((err) => show((err as Error).message, 'error'));
  }, [show]);

  const run = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      const r = await fd.import.run(selected, opts);
      setResult(r);
      show(`Imported ${r.bookmarks} bookmarks, ${r.history} history entries, ${r.passwords} passwords`);
    } catch (err) {
      show((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page narrow">
      <div className="page-header">
        <div className="row" style={{ gap: 10 }}>
          <BackForward />
          <div>
            <h1 className="page-title">Import from another browser</h1>
            <div className="page-sub">Bring your bookmarks, history and saved passwords from Chrome, Edge, Brave, Firefox, Safari and others</div>
          </div>
        </div>
      </div>
      <div className="card">
        {!browsers ? (
          <div className="empty">
            <Loader2 size={20} className="spin" />
          </div>
        ) : browsers.length === 0 ? (
          <div className="empty">
            <Globe size={26} strokeWidth={1.5} />
            <h4>No installed browsers detected</h4>
            <div>Install Chrome, Edge, Brave, Firefox or Safari with a profile, then reopen this page.</div>
          </div>
        ) : (
          <>
            <div className="field">
              <label>Source browser</label>
              <select className="input" value={selected} onChange={(e) => setSelected(e.target.value)}>
                {browsers.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} {b.profiles.length ? `(${b.profiles.length} profile${b.profiles.length === 1 ? '' : 's'})` : ''}
                  </option>
                ))}
              </select>
            </div>
            <div className="col" style={{ gap: 8, marginBottom: 14 }}>
              {(
                [
                  ['bookmarks', 'Bookmarks'],
                  ['history', 'Browsing history'],
                  ['passwords', 'Saved passwords (saved into your encrypted vault if unlocked)'],
                ] as const
              ).map(([k, label]) => (
                <label key={k} className="row" style={{ gap: 8, cursor: 'pointer' }}>
                  <input type="checkbox" checked={opts[k]} onChange={(e) => setOpts((o) => ({ ...o, [k]: e.target.checked }))} />
                  <span>{label}</span>
                </label>
              ))}
            </div>
            <button className="btn primary" disabled={busy || !selected || !Object.values(opts).some(Boolean)} onClick={() => void run()}>
              <Upload size={16} strokeWidth={1.5} /> {busy ? 'Importing…' : 'Start import'}
            </button>
          </>
        )}
        {result && (
          <div className="card" style={{ marginTop: 14, background: 'var(--fd-bg-elev2)' }}>
            <h3 className="row" style={{ gap: 8 }}>
              <CheckCircle2 size={16} style={{ color: 'var(--fd-good)' }} /> Import complete
            </h3>
            <div className="row wrap" style={{ gap: 8 }}>
              <span className="pill good">{result.bookmarks} bookmarks</span>
              <span className="pill good">{result.history} history entries</span>
              <span className="pill good">{result.passwords} passwords</span>
              {result.skipped > 0 && <span className="pill warn">{result.skipped} skipped</span>}
            </div>
            {result.errors.length > 0 && (
              <div className="col" style={{ marginTop: 10, gap: 4 }}>
                {result.errors.map((e, i) => (
                  <div key={i} style={{ color: 'var(--fd-warn)', fontSize: 12 }}>
                    {e}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
      <InlineToast toast={toast} />
    </div>
  );
}

export function LicensesPage() {
  const libs = [
    ['Electron', 'MIT', 'Desktop application runtime'],
    ['Chromium', 'BSD-3-Clause', 'Browser engine'],
    ['React', 'MIT', 'Browser chrome and internal pages UI'],
    ['adblock-rust', 'MPL-2.0', 'Shields ad and tracker blocking engine (Brave)'],
    ['@ghostery/adblocker-electron', 'MPL-2.0', 'Fallback filter engine'],
    ['hash-wasm', 'MIT', 'Argon2id key derivation in WebAssembly'],
    ['Vite', 'MIT', 'Renderer bundler'],
    ['TypeScript', 'Apache-2.0', 'Type system'],
    ['Vitest', 'MIT', 'Test runner'],
    ['lucide-react', 'ISC', 'UI icons'],
    ['Castlabs Electron (ECS)', 'MIT + Widevine terms', 'Widevine CDM-enabled Electron builds'],
    ['electron-builder', 'MIT', 'Installers and auto-updates'],
  ];
  return (
    <div className="page narrow">
      <div className="page-header">
        <div className="row" style={{ gap: 10 }}>
          <BackForward />
          <div>
            <h1 className="page-title">Open-source licenses</h1>
            <div className="page-sub">FeverDream stands on the shoulders of these projects</div>
          </div>
        </div>
      </div>
      <div className="card">
        <table className="list">
          <thead>
            <tr>
              <th>Project</th>
              <th>License</th>
              <th>Use</th>
            </tr>
          </thead>
          <tbody>
            {libs.map(([name, lic, use]) => (
              <tr key={name}>
                <td style={{ fontWeight: 500 }}>{name}</td>
                <td className="mono">{lic}</td>
                <td className="muted">{use}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="faint" style={{ fontSize: 12, marginBottom: 0 }}>
          Full license texts are included in the application bundle under the <span className="mono">LICENSES</span> folder.
        </p>
      </div>
    </div>
  );
}

export function ErrorPage() {
  const params = new URLSearchParams(location.search);
  const code = params.get('code') || '-105';
  const desc = params.get('desc') || 'ERR_NAME_NOT_RESOLVED';
  const url = params.get('url') || '';
  return (
    <div className="page narrow">
      <div className="card empty" style={{ padding: '56px 24px' }}>
        <AlertTriangle size={36} strokeWidth={1.5} style={{ color: 'var(--fd-warn)' }} />
        <h4 style={{ fontSize: 18 }}>This page can't be reached</h4>
        <p className="muted" style={{ maxWidth: 460, margin: '6px auto 14px' }}>
          {url ? (
            <>
              <span className="mono">{url}</span> could not be loaded.{' '}
            </>
          ) : null}
          Check the address for typos, your internet connection, or try again.
        </p>
        <div className="mono faint" style={{ fontSize: 11.5, marginBottom: 16 }}>
          {desc} ({code})
        </div>
        <div className="row" style={{ justifyContent: 'center', gap: 8 }}>
          <button className="btn primary" onClick={() => history.back()}>
            Go back
          </button>
          <button className="btn" onClick={() => location.reload()}>
            Try again
          </button>
          <button className="btn ghost" onClick={() => void fd.tabs.create({ url: 'feverdream://newtab' })}>
            New tab
          </button>
        </div>
      </div>
    </div>
  );
}

export function UnknownPage({ page }: { page: string }) {
  return (
    <div className="page narrow">
      <div className="card empty" style={{ padding: '56px 24px' }}>
        <Info size={32} strokeWidth={1.5} />
        <h4 style={{ fontSize: 18 }}>Unknown FeverDream page</h4>
        <div className="muted">
          There is no built-in page called <span className="mono">feverdream://{page}</span>.
        </div>
        <div className="row" style={{ justifyContent: 'center', gap: 8, marginTop: 14 }}>
          <button className="btn primary" onClick={() => void fd.tabs.create({ url: 'feverdream://newtab' })}>
            Open New Tab
          </button>
          <button className="btn" onClick={() => void fd.tabs.create({ url: 'feverdream://settings' })}>
            Settings
          </button>
        </div>
      </div>
    </div>
  );
}
