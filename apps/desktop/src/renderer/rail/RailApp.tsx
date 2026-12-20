import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Pause,
  SkipForward,
  SkipBack,
  Volume2,
  VolumeX,
  PictureInPicture2,
  Music,
  Plus,
  MessageCircle,
  Youtube,
  Twitch,
  Twitter,
  Github,
  Send,
  Mail,
  MapPin,
  Calendar,
  Music2,
  Film,
  BookOpen,
  Cpu,
  Settings,
  Sparkles,
  Globe,
  Maximize2,
  X,
  Check,
  Circle,
} from 'lucide-react';
import type { MediaInfo, SidebarApp } from '@shared/types';
import { cx, fd, formatDuration, playSound } from '../lib/fd';

const APP_ICON_MAP: Record<string, typeof Globe> = {
  youtube: Youtube,
  twitch: Twitch,
  x: Twitter,
  twitter: Twitter,
  github: Github,
  telegram: Send,
  whatsapp: MessageCircle,
  discord: MessageCircle,
  gmail: Mail,
  mail: Mail,
  maps: MapPin,
  calendar: Calendar,
  spotify: Music2,
  music: Music,
  netflix: Film,
  reddit: MessageCircle,
  docs: BookOpen,
};

function appIcon(app: SidebarApp) {
  if (app.icon) {
    if (/^https?:\/\/|^data:/.test(app.icon)) return <img src={app.icon} alt="" width={18} height={18} style={{ borderRadius: 4 }} />;
    if (app.icon.length <= 2) return <span style={{ fontSize: 14 }}>{app.icon}</span>;
  }
  const key = Object.keys(APP_ICON_MAP).find((k) => app.name.toLowerCase().includes(k) || app.url.toLowerCase().includes(k));
  const Icon = key ? APP_ICON_MAP[key] : Globe;
  return <Icon size={18} strokeWidth={1.5} />;
}

export function RailApp() {
  const [apps, setApps] = useState<SidebarApp[]>([]);
  const [activeAppId, setActiveAppId] = useState<string | null>(null);
  const [media, setMedia] = useState<MediaInfo[]>([]);
  const [mediaHubOpen, setMediaHubOpen] = useState(false);
  const [modsOpen, setModsOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [mods, setMods] = useState<{ id: string; name: string; active?: boolean }[]>([]);
  const [settings, setSettings] = useState<{ backgroundMusic: boolean; backgroundMusicVolume: number } | null>(null);
  const bgAudioRef = useRef<HTMLAudioElement | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    Promise.all([fd.sidebarApps.list(), fd.media.list(), fd.mods.list(), fd.settings.get()])
      .then(([a, m, modList, s]) => {
        if (!alive) return;
        setApps(a);
        setMedia(m);
        setMods(modList.filter((x) => x.enabled).map((x) => ({ id: x.manifest.id, name: x.manifest.name, active: s.activeModId === x.manifest.id })));
        setSettings({ backgroundMusic: s.backgroundMusic, backgroundMusicVolume: s.backgroundMusicVolume });
      })
      .catch((err) => console.error('[rail] init failed', err));
    fd.sidebarApps.active().then((a) => alive && setActiveAppId(a)).catch(() => undefined);
    const offs = [
      fd.sidebarApps.onChanged((a) => setApps(a)),
      fd.sidebarApps.onActive((a) => setActiveAppId(a)),
      fd.media.onChanged((m) => setMedia(m)),
    ];
    return () => {
      alive = false;
      offs.forEach((o) => o());
    };
  }, []);

  useEffect(() => {
    if (!settings?.backgroundMusic) {
      bgAudioRef.current?.pause();
      return;
    }
    let cancelled = false;
    const active = mods.find((m) => m.active);
    if (!active) return;
    fd.mods
      .getManifest(active.id)
      .then(async (manifest) => {
        if (cancelled || !manifest?.music) return;
        const url = await fd.mods.readAsset(active.id, manifest.music).catch(() => null);
        if (cancelled || !url) return;
        if (!bgAudioRef.current) {
          bgAudioRef.current = new Audio();
          bgAudioRef.current.loop = true;
        }
        bgAudioRef.current.pause();
        bgAudioRef.current = new Audio(url);
        bgAudioRef.current.loop = true;
        bgAudioRef.current.volume = Math.min(1, Math.max(0, settings.backgroundMusicVolume)) * 0.6;
        if (!cancelled) void bgAudioRef.current.play().catch(() => undefined);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      bgAudioRef.current?.pause();
    };
  }, [settings?.backgroundMusic, settings?.backgroundMusicVolume, mods]);

  const activeApp = useMemo(() => apps.find((a) => a.id === activeAppId) ?? null, [apps, activeAppId]);
  const nowPlaying = useMemo(() => media.find((m) => m.playing) ?? media[0] ?? null, [media]);

  // Exactly one flyout is open at a time; its panel width (flyout + 8px gap from
  // the 56px rail strip) tells the main process how wide to make the rail
  // WebContentsView so the flyout is never clipped by the 56px strip.
  const [appPanelDismissed, setAppPanelDismissed] = useState(false);
  useEffect(() => {
    if (activeAppId) setAppPanelDismissed(false);
  }, [activeAppId]);
  const showAppFlyout = !!activeApp && !appPanelDismissed;
  const closeFlyouts = useCallback(() => {
    setMediaHubOpen(false);
    setModsOpen(false);
    setAddOpen(false);
    setAppPanelDismissed(true);
  }, []);
  const anyFlyoutOpen = mediaHubOpen || modsOpen || addOpen || showAppFlyout;
  const panelWidth = mediaHubOpen ? 356 : modsOpen || addOpen ? 308 : showAppFlyout ? 228 : 0;
  useEffect(() => {
    void fd.rail?.setPanelWidth(panelWidth).catch(() => undefined);
  }, [panelWidth]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && anyFlyoutOpen) {
        e.preventDefault();
        closeFlyouts();
      }
    };
    const onDown = (e: MouseEvent) => {
      if (!anyFlyoutOpen) return;
      const t = e.target as Node | null;
      if (!t) return;
      const root = rootRef.current;
      if (root?.contains(t)) return;
      if ((t as HTMLElement).closest?.('.rail-flyout')) return;
      closeFlyouts();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onDown);
    };
  }, [anyFlyoutOpen, closeFlyouts]);
  // While a flyout is open the rail view is a wider drawer; keep the rail strip
  // pinned to its 56px width and only intercept clicks that are actually on the
  // transparent drawer backdrop.
  const onBackdropDown = (e: React.MouseEvent) => {
    if (!anyFlyoutOpen) return;
    const t = e.target as HTMLElement | null;
    if (!t || t.closest('.rail-flyout') || t.closest('.rail-btn')) return;
    closeFlyouts();
  };

  const openApp = (app: SidebarApp) => {
    playSound('click');
    closeFlyouts();
    void fd.sidebarApps.open(app.id);
  };

  const addApp = async () => {
    const name = newName.trim();
    let url = newUrl.trim();
    if (!name || !url) return;
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
    try {
      const app = await fd.sidebarApps.add({ name, url });
      setApps((prev) => [...prev, app]);
      setNewName('');
      setNewUrl('');
      setAddOpen(false);
    } catch (err) {
      console.error('[rail] add app failed', err);
    }
  };

  const togglePlay = useCallback((item: MediaInfo) => {
    playSound('click');
    void fd.media.command(item.tabId, { command: 'toggle' });
  }, []);

  return (
    <div className={cx('rail-root', anyFlyoutOpen && 'drawer-open')} role="toolbar" aria-label="FeverDream sidebar" ref={rootRef} onMouseDown={onBackdropDown}>
      <div className="rail-strip">
      <div className="rail-logo" title="FeverDream">
        F
      </div>

      <RailButton
        label="Media Hub"
        active={mediaHubOpen}
        onClick={() => {
          playSound('click');
          setModsOpen(false);
          setAddOpen(false);
          setMediaHubOpen((v) => !v);
        }}
        badge={media.some((m) => m.playing)}
      >
        <Music size={18} strokeWidth={1.5} />
      </RailButton>

      <RailButton
        label="Mods"
        active={modsOpen}
        onClick={() => {
          playSound('click');
          setMediaHubOpen(false);
          setAddOpen(false);
          setModsOpen((v) => !v);
        }}
      >
        <Sparkles size={18} strokeWidth={1.5} />
      </RailButton>

      <div className="rail-divider" />

      {apps
        .filter((a) => a.enabled)
        .map((app) => (
          <RailButton
            key={app.id}
            label={app.name}
            active={activeAppId === app.id}
            onClick={() => (activeAppId === app.id ? (showAppFlyout ? void fd.sidebarApps.close(activeAppId ?? '') : setAppPanelDismissed(false)) : openApp(app))}
            onContextMenu={(e) => {
              e.preventDefault();
              if (confirm(`Remove ${app.name} from sidebar?`)) void fd.sidebarApps.remove(app.id).then(() => setApps((prev) => prev.filter((x) => x.id !== app.id)));
            }}
            badge={!!app.badge}
          >
            {appIcon(app)}
          </RailButton>
        ))}

      <RailButton
        label="Add sidebar app"
        active={addOpen}
        onClick={() => {
          setMediaHubOpen(false);
          setModsOpen(false);
          setAddOpen((v) => !v);
        }}
      >
        <Plus size={18} strokeWidth={1.5} />
      </RailButton>

      <div className="rail-spacer" />

      {nowPlaying && (
        <RailButton
          label={nowPlaying.playing ? `Now playing: ${nowPlaying.title}` : `Paused: ${nowPlaying.title}`}
          active={nowPlaying.playing}
          onClick={() => {
            setModsOpen(false);
            setAddOpen(false);
            setMediaHubOpen(true);
            togglePlay(nowPlaying);
          }}
          badge={nowPlaying.playing}
        >
          <EqualizerIcon playing={nowPlaying.playing} />
        </RailButton>
      )}

      <RailButton label="Performance" onClick={() => void fd.tabs.create({ url: 'feverdream://performance' })}>
        <Cpu size={18} strokeWidth={1.5} />
      </RailButton>
      <RailButton label="Settings" onClick={() => void fd.tabs.create({ url: 'feverdream://settings' })}>
        <Settings size={18} strokeWidth={1.5} />
      </RailButton>
      </div>

      {mediaHubOpen && (
        <div className="rail-flyout" style={{ width: 348 }}>
          <div className="panel-row" style={{ marginBottom: 10 }}>
            <div className="panel-title row" style={{ gap: 8 }}>
              <Music size={16} strokeWidth={1.5} /> Media Hub
            </div>
            <button className="icon-btn" onClick={() => setMediaHubOpen(false)} aria-label="Close media hub">
              <X size={16} strokeWidth={1.5} />
            </button>
          </div>
          {media.length === 0 ? (
            <div className="empty" style={{ padding: '26px 10px' }}>
              <Music size={26} strokeWidth={1.5} />
              <h4>Nothing playing</h4>
              <div>Play audio or video on any site — YouTube, Spotify, SoundCloud — and control it from here.</div>
            </div>
          ) : (
            <div className="col" style={{ gap: 8 }}>
              {media.map((m) => (
                <MediaCard key={`${m.tabId}-${m.url}`} item={m} />
              ))}
            </div>
          )}
        </div>
      )}

      {modsOpen && (
        <div className="rail-flyout" style={{ width: 300 }}>
          <div className="panel-row" style={{ marginBottom: 10 }}>
            <div className="panel-title row" style={{ gap: 8 }}>
              <Sparkles size={16} strokeWidth={1.5} /> Quick mods
            </div>
            <button className="icon-btn" onClick={() => setModsOpen(false)} aria-label="Close mods">
              <X size={16} strokeWidth={1.5} />
            </button>
          </div>
          <div className="col" style={{ gap: 4 }}>
            {mods.map((m) => (
              <button
                key={m.id}
                className={cx('suggestion', m.active && 'selected')}
                onClick={() => {
                  playSound('toggle');
                  void fd.mods.activate(m.id);
                  setMods((prev) => prev.map((x) => ({ ...x, active: x.id === m.id })));
                }}
              >
                <span className="suggestion-icon" style={{ color: m.active ? 'var(--fd-accent-ink)' : undefined }}>
                  {m.active ? <Check size={16} strokeWidth={1.5} /> : <Circle size={16} strokeWidth={1.5} />}
                </span>
                <span className="suggestion-text">{m.name}</span>
              </button>
            ))}
            <button className="btn ghost sm" style={{ marginTop: 6 }} onClick={() => void fd.tabs.create({ url: 'feverdream://mods' })}>
              Open Mods gallery
            </button>
          </div>
        </div>
      )}

      {addOpen && (
        <div className="rail-flyout" style={{ width: 300 }}>
          <div className="panel-row" style={{ marginBottom: 10 }}>
            <div className="panel-title">Add sidebar app</div>
            <button className="icon-btn" onClick={() => setAddOpen(false)} aria-label="Close">
              <X size={16} strokeWidth={1.5} />
            </button>
          </div>
          <div className="field">
            <label>Name</label>
            <input className="input" placeholder="YouTube" value={newName} onChange={(e) => setNewName(e.target.value)} autoFocus />
          </div>
          <div className="field">
            <label>URL</label>
            <input className="input" placeholder="https://www.youtube.com" value={newUrl} onChange={(e) => setNewUrl(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void addApp()} />
          </div>
          <div className="row between">
            <span className="faint" style={{ fontSize: 11 }}>
              Opens in an isolated sidebar view
            </span>
            <button className="btn primary sm" disabled={!newName.trim() || !newUrl.trim()} onClick={() => void addApp()}>
              Add
            </button>
          </div>
        </div>
      )}

      {showAppFlyout && activeApp && (
        <div className="rail-flyout" style={{ width: 220, padding: 10 }}>
          <div className="row between">
            <span style={{ fontWeight: 500, fontSize: 12.5 }}>{activeApp.name}</span>
            <div className="row" style={{ gap: 2 }}>
              <button className="icon-btn" title="Open in tab" style={{ width: 26, height: 26 }} onClick={() => void fd.tabs.create({ url: activeApp.url })}>
                <Maximize2 size={16} strokeWidth={1.5} />
              </button>
              <button className="icon-btn" title="Close sidebar app" style={{ width: 26, height: 26 }} onClick={() => void fd.sidebarApps.close(activeAppId ?? '')}>
                <X size={16} strokeWidth={1.5} />
              </button>
            </div>
          </div>
          <div className="faint" style={{ fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {activeApp.url}
          </div>
        </div>
      )}
    </div>
  );
}

function RailButton({
  label,
  children,
  active,
  badge,
  onClick,
  onContextMenu,
}: {
  label: string;
  children: React.ReactNode;
  active?: boolean;
  badge?: boolean;
  onClick?: () => void;
  onContextMenu?: (e: React.MouseEvent) => void;
}) {
  return (
    <button className={cx('rail-btn', active && 'active')} onClick={onClick} onContextMenu={onContextMenu} aria-label={label} aria-pressed={!!active} title={label}>
      {children}
      {badge && <span className="rail-badge" />}
    </button>
  );
}

function EqualizerIcon({ playing }: { playing: boolean }) {
  return (
    <span className="eq-icon" aria-hidden="true">
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className={cx('eq-bar', playing && 'live')}
          style={{
            transform: playing ? undefined : 'scaleY(0.35)',
            animationDelay: playing ? `${i * 0.12}s` : undefined,
            opacity: playing ? 0.9 : 0.5,
          }}
        />
      ))}
    </span>
  );
}

function MediaCard({ item }: { item: MediaInfo }) {
  const [progress, setProgress] = useState(item.currentTime);
  const [muted, setMuted] = useState(item.muted);
  const [volume, setVolume] = useState(item.volume);
  const [siteMuted, setSiteMuted] = useState(false);
  const dragging = useRef(false);

  useEffect(() => {
    if (!dragging.current) setProgress(item.currentTime);
  }, [item.currentTime]);
  useEffect(() => setMuted(item.muted), [item.muted]);
  useEffect(() => setVolume(item.volume), [item.volume]);
  useEffect(() => {
    fd.media
      .sitePrefs()
      .then((p) => setSiteMuted(!!p[item.site]?.muted))
      .catch(() => undefined);
  }, [item.site]);

  const cmd = (command: Parameters<typeof fd.media.command>[1]['command'], value?: number) => {
    void fd.media.command(item.tabId, { command, value });
  };

  return (
    <div className="media-card">
      <div
        className="media-art"
        style={item.artwork ? { backgroundImage: `url(${item.artwork})`, color: 'transparent' } : undefined}
      >
        {!item.artwork && (item.isVideo ? <Film size={22} strokeWidth={1.5} /> : <Music size={22} strokeWidth={1.5} />)}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="media-title" title={item.title}>
          {item.title || 'Untitled media'}
        </div>
        <div className="faint" style={{ fontSize: 11.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {item.artist || item.site}
        </div>
        <div className="row" style={{ gap: 6, marginTop: 6 }}>
          <span className="faint mono" style={{ fontSize: 10.5 }}>
            {formatDuration(progress)}
          </span>
          <input
            type="range"
            min={0}
            max={Math.max(1, item.duration)}
            step={1}
            value={Math.min(progress, Math.max(1, item.duration))}
            onMouseDown={() => (dragging.current = true)}
            onMouseUp={(e) => {
              dragging.current = false;
              cmd('seek', Number((e.target as HTMLInputElement).value));
            }}
            onChange={(e) => setProgress(Number(e.target.value))}
            className="range"
            aria-label="Seek"
          />
          <span className="faint mono" style={{ fontSize: 10.5 }}>
            {formatDuration(item.duration)}
          </span>
        </div>
        <div className="row between" style={{ marginTop: 6 }}>
          <div className="row" style={{ gap: 2 }}>
            {item.hasPrev && (
              <button className="icon-btn" style={{ width: 26, height: 26 }} title="Previous" aria-label="Previous track" onClick={() => cmd('prev')}>
                <SkipBack size={16} strokeWidth={1.5} />
              </button>
            )}
            <button className="icon-btn" style={{ width: 30, height: 30, color: 'var(--fd-accent-ink)' }} title={item.playing ? 'Pause' : 'Play'} aria-label={item.playing ? 'Pause' : 'Play'} onClick={() => cmd('toggle')}>
              {item.playing ? <Pause size={16} strokeWidth={1.5} /> : <Play size={16} strokeWidth={1.5} />}
            </button>
            {item.hasNext && (
              <button className="icon-btn" style={{ width: 26, height: 26 }} title="Next" aria-label="Next track" onClick={() => cmd('next')}>
                <SkipForward size={16} strokeWidth={1.5} />
              </button>
            )}
          </div>
          <div className="row" style={{ gap: 2 }}>
            <button
              className="icon-btn"
              style={{ width: 26, height: 26 }}
              title={muted ? 'Unmute' : 'Mute'}
              aria-label={muted ? 'Unmute' : 'Mute'}
              onClick={() => {
                const next = !muted;
                setMuted(next);
                cmd('mute');
              }}
            >
              {muted ? <VolumeX size={16} strokeWidth={1.5} /> : <Volume2 size={16} strokeWidth={1.5} />}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={muted ? 0 : volume}
              onChange={(e) => {
                const v = Number(e.target.value);
                setVolume(v);
                cmd('volume', v);
              }}
              className="range range-sm"
              aria-label="Volume"
            />
            <button
              className="icon-btn"
              style={{ width: 30, height: 30 }}
              title="Open mini player (always on top)"
              aria-label="Open mini player"
              onClick={() => {
                playSound('click');
                void fd.miniPlayer.open(item.tabId);
              }}
            >
              <PictureInPicture2 size={16} strokeWidth={1.5} />
            </button>
          </div>
        </div>
        <div className="row" style={{ gap: 6, marginTop: 6 }}>
          <button
            className={cx('btn sm', siteMuted && 'primary')}
            style={{ height: 24, fontSize: 11 }}
            title="Mute this site in all tabs"
            onClick={() => {
              const next = !siteMuted;
              setSiteMuted(next);
              void fd.media.setSiteMuted(item.site, next);
            }}
          >
            {siteMuted ? 'Site muted' : `Mute ${item.site || 'site'}`}
          </button>
          <button className="btn ghost sm" style={{ height: 24, fontSize: 11 }} onClick={() => void fd.tabs.activate(item.tabId).catch(() => undefined)}>
            <Globe size={16} strokeWidth={1.5} /> Show tab
          </button>
        </div>
      </div>
    </div>
  );
}
