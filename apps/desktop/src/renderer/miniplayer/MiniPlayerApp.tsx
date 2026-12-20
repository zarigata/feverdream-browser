import { useEffect, useState } from 'react';
import { Play, Pause, SkipForward, SkipBack, Volume2, VolumeX, X, Pin, PinOff, Music } from 'lucide-react';
import type { MediaInfo } from '@shared/types';
import { fd, formatDuration, playSound } from '../lib/fd';

const EMPTY_MEDIA: MediaInfo | null = null;

export function MiniPlayerApp() {
  const [media, setMedia] = useState<MediaInfo | null>(null);
  const [pinned, setPinned] = useState(false);
  const [tabId, setTabId] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    let alive = true;
    const sync = (items: MediaInfo[]) => {
      if (!alive) return;
      setMedia((prev) => {
        const id = tabId ?? prev?.tabId;
        return items.find((m) => m.tabId === id) ?? items.find((m) => m.playing) ?? items[0] ?? EMPTY_MEDIA;
      });
    };
    fd.media.list().then(sync).catch(() => undefined);
    const offMedia = fd.media.onChanged(sync);
    const offState = fd.miniPlayer.onChanged((s) => {
      setPinned(s.pinned);
      setTabId(s.tabId);
    });
    fd.miniPlayer.state().then((s) => {
      if (!alive) return;
      setPinned(s.pinned);
      setTabId(s.tabId);
    });
    return () => {
      alive = false;
      offMedia();
      offState();
    };
  }, [tabId]);

  useEffect(() => {
    if (!dragging && media) setProgress(media.currentTime);
  }, [media?.currentTime, dragging]);

  const targetId = media?.tabId ?? tabId;
  const cmd = (command: 'play' | 'pause' | 'toggle' | 'next' | 'prev' | 'seek' | 'volume' | 'mute', value?: number) => {
    if (!targetId) return;
    playSound('click');
    void fd.media.command(targetId, { command, value });
  };

  const close = () => {
    void fd.miniPlayer.close();
  };

  return (
    <div className="mini-root">
      <div className="mini-header drag-region">
        <span className="mini-mark">
          <Music size={16} strokeWidth={1.5} />
        </span>
        <span className="mini-title">FeverDream Mini Player</span>
        <button
          className="icon-btn no-drag"
          style={{ width: 26, height: 26 }}
          title={pinned ? 'Unpin (allow other windows in front)' : 'Pin always on top'}
          aria-label={pinned ? 'Unpin mini player' : 'Pin mini player'}
          onClick={() => {
            const next = !pinned;
            setPinned(next);
            void fd.miniPlayer.pin(next);
          }}
        >
          {pinned ? <Pin size={16} strokeWidth={1.5} /> : <PinOff size={16} strokeWidth={1.5} />}
        </button>
        <button className="icon-btn no-drag" style={{ width: 26, height: 26 }} title="Close mini player" aria-label="Close mini player" onClick={close}>
          <X size={16} strokeWidth={1.5} />
        </button>
      </div>

      <div className="mini-body">
        <div style={{ minWidth: 0 }}>
          <div className="mini-media-title" title={media?.title}>
            {media?.title || 'Nothing playing'}
          </div>
          <div className="mini-media-sub">
            {media ? media.artist || media.site : 'Start a video or track in any tab to control it here.'}
          </div>
        </div>

        <div className="row" style={{ gap: 8 }}>
          <span className="faint mono" style={{ fontSize: 11 }}>
            {formatDuration(progress)}
          </span>
          <input
            type="range"
            min={0}
            max={Math.max(1, media?.duration ?? 1)}
            step={1}
            value={Math.min(progress, Math.max(1, media?.duration ?? 1))}
            disabled={!media}
            onMouseDown={() => setDragging(true)}
            onMouseUp={(e) => {
              setDragging(false);
              cmd('seek', Number((e.target as HTMLInputElement).value));
            }}
            onChange={(e) => setProgress(Number(e.target.value))}
            className="range"
            aria-label="Seek"
          />
          <span className="faint mono" style={{ fontSize: 11 }}>
            {formatDuration(media?.duration ?? 0)}
          </span>
        </div>

        <div className="row between">
          <div className="row" style={{ gap: 4 }}>
            {media?.hasPrev && (
              <button className="icon-btn" title="Previous" aria-label="Previous" onClick={() => cmd('prev')}>
                <SkipBack size={18} strokeWidth={1.5} />
              </button>
            )}
            <button
              className="btn primary mini-play"
              disabled={!media}
              onClick={() => cmd('toggle')}
              title={media?.playing ? 'Pause' : 'Play'}
              aria-label={media?.playing ? 'Pause' : 'Play'}
            >
              {media?.playing ? <Pause size={18} strokeWidth={1.5} /> : <Play size={18} strokeWidth={1.5} />}
            </button>
            {media?.hasNext && (
              <button className="icon-btn" title="Next" aria-label="Next" onClick={() => cmd('next')}>
                <SkipForward size={18} strokeWidth={1.5} />
              </button>
            )}
          </div>
          <div className="row" style={{ gap: 4 }}>
            <button className="icon-btn" title={media?.muted ? 'Unmute' : 'Mute'} aria-label={media?.muted ? 'Unmute' : 'Mute'} onClick={() => cmd('mute')}>
              {media?.muted ? <VolumeX size={16} strokeWidth={1.5} /> : <Volume2 size={16} strokeWidth={1.5} />}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={media?.muted ? 0 : media?.volume ?? 1}
              disabled={!media}
              onChange={(e) => cmd('volume', Number(e.target.value))}
              className="range range-sm"
              aria-label="Volume"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
