import { useEffect, useMemo, useState } from 'react';
import { Sparkles, Upload, Link2, Trash2, Download, Play, Volume2, Image as ImageIcon, Check, Power, RefreshCw, FolderOpen } from 'lucide-react';
import type { InstalledMod, ModManifest } from '@shared/types';
import { fd, formatBytes } from '../lib/fd';
import { BackForward, InlineToast, useInlineToast } from './shared';

const SOUND_SAMPLES: { key: keyof NonNullable<ModManifest['sounds']>; label: string }[] = [
  { key: 'click', label: 'Click' },
  { key: 'tabOpen', label: 'Tab open' },
  { key: 'tabClose', label: 'Tab close' },
  { key: 'navigate', label: 'Navigate' },
  { key: 'download', label: 'Download' },
  { key: 'error', label: 'Error' },
  { key: 'toggle', label: 'Toggle' },
  { key: 'keyPress', label: 'Key press' },
  { key: 'startup', label: 'Startup' },
];

export function ModsPage() {
  const [mods, setMods] = useState<InstalledMod[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const { toast, show } = useInlineToast();

  const refresh = async () => {
    const [list, settings] = await Promise.all([fd.mods.list(), fd.settings.get()]);
    setMods(list);
    setActiveId(settings.activeModId);
  };

  useEffect(() => {
    void refresh().catch(() => undefined);
    const off = fd.mods.onChanged((list) => setMods(list));
    const offSettings = fd.settings.onChanged((s) => setActiveId(s.activeModId));
    return () => {
      off();
      offSettings();
    };
  }, []);

  const installFile = async () => {
    setBusy(true);
    try {
      const res = await fd.mods.installFile();
      if (res) {
        if (res.ok) show(`Installed ${res.mod?.manifest.name ?? 'mod'}`);
        else show(res.error ?? 'Could not install mod', 'error');
        await refresh();
      }
    } finally {
      setBusy(false);
    }
  };

  const installUrl = async () => {
    if (!url.trim()) return;
    setBusy(true);
    try {
      const res = await fd.mods.installUrl(url.trim());
      if (res.ok) {
        show(`Installed ${res.mod?.manifest.name ?? 'mod'}`);
        setUrl('');
      } else {
        show(res.error ?? 'Could not install mod', 'error');
      }
      await refresh();
    } catch (err) {
      show((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const activate = async (id: string) => {
    const next = activeId === id ? null : id;
    await fd.mods.activate(next);
    setActiveId(next);
    show(next ? 'Mod applied' : 'Reverted to default theme');
  };

  const toggleEnabled = async (m: InstalledMod) => {
    if (m.source === 'builtin') {
      show('Built-in mods can\'t be disabled — deactivate or switch to another mod instead', 'info');
      return;
    }
    const enabled = !m.enabled;
    await fd.mods.setEnabled(m.manifest.id, enabled);
    setMods((prev) => prev.map((x) => (x.manifest.id === m.manifest.id ? { ...x, enabled } : x)));
  };

  const playSample = async (modId: string, asset: string) => {
    const dataUrl = await fd.mods.readAsset(modId, asset).catch(() => null);
    if (!dataUrl) return show('Could not read sound asset', 'error');
    try {
      const audio = new Audio(dataUrl);
      await audio.play();
    } catch {
      show('Could not play sound', 'error');
    }
  };

  const sorted = useMemo(() => [...mods].sort((a, b) => Number(b.enabled) - Number(a.enabled) || a.manifest.name.localeCompare(b.manifest.name)), [mods]);
  const activeMod = mods.find((m) => m.manifest.id === activeId) ?? null;

  return (
    <div className="page">
      <div className="page-header">
        <div className="row" style={{ gap: 10 }}>
          <BackForward />
          <div>
            <h1 className="page-title">Mods & themes</h1>
            <div className="page-sub">Change the browser's look, sounds and ambience with .fmod packages</div>
          </div>
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          <button className="btn primary sm" disabled={busy} onClick={() => void installFile()}>
            <Upload size={16} strokeWidth={1.5} /> Install .fmod file
          </button>
          <button className="btn sm" onClick={() => void fd.tabs.create({ url: 'feverdream://settings#appearance' })}>
            <Sparkles size={16} strokeWidth={1.5} /> Appearance settings
          </button>
        </div>
      </div>

      <div className="card">
        <div className="grid two" style={{ alignItems: 'end' }}>
          <div className="field" style={{ marginBottom: 0 }}>
            <label>Install from URL</label>
            <div className="row" style={{ gap: 8 }}>
              <input className="input" placeholder="https://mods.feverdream.dev/my-mod.fmod" value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void installUrl()} />
              <button className="btn" disabled={busy || !url.trim()} onClick={() => void installUrl()}>
                <Link2 size={16} strokeWidth={1.5} /> Install
              </button>
            </div>
          </div>
          <div className="faint" style={{ fontSize: 12 }}>
            <span style={{ color: 'var(--fd-text-dim)', fontWeight: 500 }}>.fmod packages</span> are zip archives with a <span className="mono">manifest.json</span> (id, name, version, author) plus optional theme colors, sounds, wallpaper, cursor and ambient music.
          </div>
        </div>
      </div>

      {activeMod && (
        <div className="hero-card">
          <div className="row between wrap" style={{ gap: 12 }}>
            <div>
              <div className="faint" style={{ fontSize: 11.5 }}>
                Active mod
              </div>
              <h2 style={{ margin: '4px 0 2px' }}>{activeMod.manifest.name}</h2>
              <div className="muted">
                v{activeMod.manifest.version} by {activeMod.manifest.author}
                {activeMod.manifest.description ? ` — ${activeMod.manifest.description}` : ''}
              </div>
            </div>
            <button className="btn" onClick={() => void activate(activeMod.manifest.id)}>
              <Power size={16} strokeWidth={1.5} /> Deactivate
            </button>
          </div>
        </div>
      )}

      {sorted.length === 0 ? (
        <div className="card empty">
          <Sparkles size={28} strokeWidth={1.5} />
          <h4>No mods installed</h4>
          <div>Install a .fmod package from a file or URL to customize themes, sounds and wallpapers.</div>
        </div>
      ) : (
        <div className="grid three">
          {sorted.map((m) => {
            const isActive = activeId === m.manifest.id;
            const { manifest } = m;
            const soundKeys = SOUND_SAMPLES.filter((s) => manifest.sounds?.[s.key]);
            const themeColors = Object.entries(manifest.theme ?? {}).slice(0, 6);
            return (
              <div key={manifest.id} className={`mod-card ${isActive ? 'active' : ''}`} style={{ opacity: m.enabled ? 1 : 0.62 }}>
                <div className="mod-preview">
                  {themeColors.length > 0 && (
                    <span className="mod-ramp" aria-hidden="true">
                      {themeColors.map(([k, v]) => (
                        <span key={k} style={{ background: String(v) }} />
                      ))}
                    </span>
                  )}
                  <span className="mod-preview-name">{manifest.name}</span>
                </div>
                <div className="panel-row">
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{manifest.name}</div>
                    <div className="faint" style={{ fontSize: 11.5 }}>
                      v{manifest.version} · {manifest.author}
                    </div>
                  </div>
                  <button
                    className={`switch ${m.enabled ? 'on' : ''}`}
                    role="switch"
                    aria-checked={m.enabled}
                    disabled={m.source === 'builtin'}
                    title={m.source === 'builtin' ? 'Built-in mods stay enabled' : undefined}
                    onClick={() => void toggleEnabled(m)}
                    aria-label={`Enable ${manifest.name}`}
                  />
                </div>
                {manifest.description && (
                  <div className="muted" style={{ fontSize: 12 }}>
                    {manifest.description}
                  </div>
                )}
                <div className="row wrap" style={{ gap: 4 }}>
                  <span className="pill">{m.source === 'builtin' ? 'Built-in' : m.source === 'url' ? 'From URL' : 'From file'}</span>
                  {manifest.theme && <span className="pill accent">Theme</span>}
                  {manifest.sounds && soundKeys.length > 0 && <span className="pill accent">Sounds</span>}
                  {manifest.wallpaper && <span className="pill accent">Wallpaper</span>}
                  {manifest.music && <span className="pill accent">Ambient</span>}
                  {manifest.cursor && <span className="pill accent">Cursor</span>}
                </div>
                <div className="row wrap" style={{ gap: 6, marginTop: 'auto' }}>
                  <button className={`btn sm ${isActive ? '' : 'primary'}`} disabled={!m.enabled || m.source === 'builtin'} onClick={() => void activate(manifest.id)} title={m.source === 'builtin' ? 'Switch themes in Appearance settings' : ''}>
                    {isActive ? <Check size={16} strokeWidth={1.5} /> : <Sparkles size={16} strokeWidth={1.5} />}
                    {isActive ? 'Active' : 'Apply'}
                  </button>
                  <button className="btn ghost sm" onClick={() => setExpanded(expanded === manifest.id ? null : manifest.id)}>
                    Details
                  </button>
                  <button
                    className="btn ghost sm"
                    title="Export .fmod"
                    onClick={() => {
                      void fd.mods.export(manifest.id).then((p) => (p ? show(`Exported to ${p}`) : show('Export cancelled', 'info')));
                    }}
                  >
                    <Download size={16} strokeWidth={1.5} />
                  </button>
                  {m.source !== 'builtin' && (
                    <button
                      className="icon-btn"
                      style={{ width: 26, height: 26 }}
                      title="Uninstall mod"
                      onClick={() => {
                        if (confirm(`Uninstall ${manifest.name}? This removes its files from your profile.`)) {
                          void fd.mods.uninstall(manifest.id).then(() => {
                            setMods((prev) => prev.filter((x) => x.manifest.id !== manifest.id));
                            show('Mod uninstalled');
                          });
                        }
                      }}
                    >
                      <Trash2 size={16} strokeWidth={1.5} />
                    </button>
                  )}
                </div>

                {expanded === manifest.id && (
                  <div style={{ borderTop: '1px solid var(--fd-border)', paddingTop: 10, marginTop: 4 }} className="col">
                    {themeColors.length > 0 && (
                      <div>
                        <div className="faint" style={{ fontSize: 11, marginBottom: 4 }}>
                          Theme tokens
                        </div>
                        <div className="row wrap" style={{ gap: 5 }}>
                          {themeColors.map(([k, v]) => (
                            <span key={k} className="row" style={{ gap: 4, fontSize: 11, background: 'var(--fd-bg-elev2)', borderRadius: 6, padding: '2px 6px' }}>
                              <span style={{ width: 11, height: 11, borderRadius: 3, background: String(v), border: '1px solid var(--fd-border)' }} />
                              <span className="mono">{k}</span>
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                    {soundKeys.length > 0 && (
                      <div>
                        <div className="faint" style={{ fontSize: 11, marginBottom: 4 }}>
                          Sounds
                        </div>
                        <div className="row wrap" style={{ gap: 5 }}>
                          {soundKeys.map((s) => (
                            <button key={s.key} className="btn sm" onClick={() => void playSample(manifest.id, manifest.sounds![s.key]!)}>
                              <Volume2 size={16} strokeWidth={1.5} /> {s.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                    {manifest.wallpaper && (
                      <div className="row" style={{ gap: 6 }}>
                        <ImageIcon size={16} className="faint" />
                        <span className="faint" style={{ fontSize: 11.5 }}>
                          Wallpaper: <span className="mono">{manifest.wallpaper}</span>
                        </span>
                      </div>
                    )}
                    {manifest.music && (
                      <div className="row" style={{ gap: 6 }}>
                        <Play size={16} className="faint" />
                        <span className="faint" style={{ fontSize: 11.5 }}>
                          Ambient music: <span className="mono">{manifest.music}</span> (toggle in Settings → Sounds)
                        </span>
                      </div>
                    )}
                    <div className="row" style={{ gap: 6 }}>
                      <FolderOpen size={16} className="faint" />
                      <span className="faint" style={{ fontSize: 11.5 }}>
                        {formatBytes(m.sizeBytes)} · installed {new Date(m.installedAt).toLocaleDateString()} · <span className="mono">{manifest.id}</span>
                      </span>
                    </div>
                    <div className="row" style={{ gap: 6 }}>
                      <button className="btn ghost sm" onClick={() => void fd.app.openPath(manifest.id ? m.dir : m.dir).catch((err) => show(`No folder access: ${(err as Error).message}`, 'info'))}>
                        <FolderOpen size={16} strokeWidth={1.5} /> Open folder
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <div className="section-title">Making your own mod</div>
      <div className="card">
        <p className="muted" style={{ marginTop: 0 }}>
          A <span className="mono">.fmod</span> is a zip file containing <span className="mono">manifest.json</span> and its assets. Example manifest:
        </p>
        <pre className="mono" style={{ background: 'var(--fd-bg-elev2)', border: '1px solid var(--fd-border)', borderRadius: 10, padding: 14, fontSize: 12, overflow: 'auto', margin: 0, userSelect: 'text' }}>
{`{
  "id": "aurora-dream",
  "name": "Aurora Dream",
  "version": "1.0.0",
  "author": "You",
  "description": "Soft green aurora theme with chimes",
  "schemaVersion": 1,
  "theme": { "--fd-accent": "#39d98a", "--fd-bg": "#07100d", "--fd-surface": "#0e1a16" },
  "sounds": { "click": "sounds/click.wav", "tabOpen": "sounds/open.wav" },
  "music": "ambient/aurora.mp3",
  "wallpaper": "wallpapers/aurora.jpg"
}`}
        </pre>
        <div className="row" style={{ gap: 8, marginTop: 12 }}>
          <button className="btn sm" onClick={() => void fd.tabs.create({ url: 'feverdream://settings#appearance' })}>
            <RefreshCw size={16} strokeWidth={1.5} /> Customize default theme manually
          </button>
        </div>
      </div>
      <InlineToast toast={toast} />
    </div>
  );
}
