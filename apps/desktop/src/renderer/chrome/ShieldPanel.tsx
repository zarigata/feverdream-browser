import { useEffect, useState } from 'react';
import { Shield, RefreshCw, SlidersHorizontal } from 'lucide-react';
import type { ShieldCounters, ShieldLevel, ShieldSiteReport, TabState } from '@shared/types';
import { cx, fd, playSound } from '../lib/fd';

interface Props {
  tab: TabState;
  windowId: string;
  onClose: () => void;
  onNavigate?: (url: string) => void;
}

const LEVELS: { id: ShieldLevel; label: string; desc: string }[] = [
  { id: 'standard', label: 'Standard', desc: 'Ads and trackers' },
  { id: 'aggressive', label: 'Aggressive', desc: 'Strict fingerprinting and referrer trimming' },
  { id: 'off', label: 'Off', desc: 'No blocking on this site' },
];

function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
}

export function ShieldPanel({ tab, windowId, onClose, onNavigate }: Props) {
  const origin = originOf(tab.url);
  const [report, setReport] = useState<ShieldSiteReport | null>(null);
  const [counters, setCounters] = useState<ShieldCounters | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    if (!origin || origin.startsWith('feverdream:')) return;
    Promise.all([fd.shields.siteReport(origin), fd.shields.report(tab.id)])
      .then(([r, c]) => {
        if (!alive) return;
        setReport(r);
        setCounters(c);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [origin, tab.id]);

  useEffect(() => {
    const offChanged = fd.shields.onChanged((ev) => {
      if (ev.origin === origin) setReport(ev.report);
    });
    const offCounters = fd.tabs.onCountersChanged((ev) => {
      if (ev.tabId === tab.id) setCounters(ev.counters);
    });
    return () => {
      offChanged();
      offCounters();
    };
  }, [origin, tab.id]);

  if (!origin || origin.startsWith('feverdream:')) {
    return (
      <div className="popover" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
        <div className="panel-title row" style={{ gap: 8 }}>
          <Shield size={16} strokeWidth={1.5} /> Shields
        </div>
        <p className="shield-empty">Shields are active on websites. Open an http(s) page to see what is blocked for that site.</p>
      </div>
    );
  }

  const settings = report?.settings;
  const level: ShieldLevel = settings?.level ?? report?.level ?? 'standard';
  const enabled = settings?.enabled ?? report?.enabled ?? true;

  const patch = async (p: Partial<NonNullable<ShieldSiteReport['settings']>>) => {
    playSound('toggle');
    setBusy(true);
    try {
      const r = await fd.shields.setSite(origin, p);
      setReport(r);
    } finally {
      setBusy(false);
    }
  };

  const toggleTab = async () => {
    playSound('toggle');
    const r = await fd.shields.toggle(tab.id, !enabled);
    if (r) setReport(r);
    else void fd.shields.siteReport(origin).then(setReport);
  };

  const c: ShieldCounters = counters ?? { ads: 0, trackers: 0, scripts: 0, fingerprints: 0, httpsUpgrades: 0, total: tab.blockedCount };
  const blocked = c.total > 0 ? c.total : c.ads + c.trackers + c.fingerprints + c.scripts;
  const host = (() => {
    try {
      return new URL(origin).hostname.replace(/^www\./, '');
    } catch {
      return origin;
    }
  })();

  const rows: { key: keyof ShieldCounters; label: string }[] = [
    { key: 'ads', label: 'Ads' },
    { key: 'trackers', label: 'Trackers' },
    { key: 'scripts', label: 'Scripts' },
    { key: 'fingerprints', label: 'Fingerprints' },
    { key: 'httpsUpgrades', label: 'HTTPS upgrades' },
  ];
  const max = Math.max(1, ...rows.map((r) => c[r.key] as number));

  return (
    <div className="popover" style={{ width: 380 }} onKeyDown={(e) => e.key === 'Escape' && onClose()} role="dialog" aria-label={`Shields for ${host}`}>
      <div className="panel-row" style={{ marginBottom: 12 }}>
        <div style={{ minWidth: 0 }}>
          <div className="panel-title row" style={{ gap: 8 }}>
            <Shield size={16} strokeWidth={1.5} />
            <span className="shield-host">Shields on {host}</span>
          </div>
          <div className="faint" style={{ fontSize: 11.5, marginTop: 2 }}>
            {enabled ? 'Protections are active for this site' : 'Shields are turned off for this site'}
          </div>
        </div>
        <button
          className={cx('switch', enabled && 'on')}
          onClick={toggleTab}
          role="switch"
          aria-checked={enabled}
          aria-label="Enable Shields for this tab"
        />
      </div>

      <div className="ledger-total">
        <span className="ledger-total-value">{blocked}</span>
        <span className="ledger-total-label">requests blocked on this tab</span>
      </div>
      <div className="ledger" style={{ marginBottom: 14 }}>
        {rows.map((r) => {
          const value = c[r.key] as number;
          return (
            <div className="ledger-row" key={r.key}>
              <span className="ledger-label">{r.label}</span>
              <span className="meter" aria-hidden="true">
                <span style={{ width: `${Math.round((value / max) * 100)}%` }} />
              </span>
              <span className="ledger-count">{value}</span>
            </div>
          );
        })}
      </div>

      <div className="row between" style={{ marginBottom: 6 }}>
        <span className="muted" style={{ fontSize: 12, fontWeight: 500 }}>
          Protection level
        </span>
      </div>
      <div className="segmented" style={{ display: 'flex', marginBottom: 12 }} role="group" aria-label="Protection level">
        {LEVELS.map((l) => (
          <button
            key={l.id}
            className={cx(level === l.id && 'on')}
            disabled={busy}
            onClick={() => void patch({ level: l.id })}
            title={l.desc}
            style={{ flex: 1 }}
            aria-pressed={level === l.id}
          >
            {l.label}
          </button>
        ))}
      </div>

      <div className="site-toggles">
        <ToggleRow
          label="Block ads and trackers"
          desc="Network-level blocking from filter lists"
          checked={settings?.blockTrackers ?? true}
          onChange={(v) => void patch({ blockTrackers: v })}
          disabled={level === 'off'}
        />
        <ToggleRow
          label="Block fingerprinting"
          desc="Stop canvas, audio and hardware fingerprint probes"
          checked={settings?.blockFingerprinting ?? true}
          onChange={(v) => void patch({ blockFingerprinting: v })}
          disabled={level === 'off'}
        />
        <ToggleRow
          label="Block scripts"
          desc="Stop anti-adblock and tracking scripts at document-start"
          checked={settings?.blockScripts ?? true}
          onChange={(v) => void patch({ blockScripts: v })}
          disabled={level === 'off'}
        />
        <ToggleRow
          label="HTTPS upgrades"
          desc="Try HTTPS before falling back to HTTP"
          checked={settings?.httpsUpgrade ?? true}
          onChange={(v) => void patch({ httpsUpgrade: v })}
        />
        <ToggleRow
          label="Trim referrer"
          desc="Cross-site requests only see the origin"
          checked={settings?.referrerTrimming ?? true}
          onChange={(v) => void patch({ referrerTrimming: v })}
        />
      </div>

      <div className="divider" />
      <div className="row between">
        <button
          className="btn ghost sm"
          onClick={() => {
            void fd.shields.resetSite(origin).then((r) => {
              setReport(r);
              void fd.shields.report(tab.id).then(setCounters).catch(() => undefined);
            });
          }}
        >
          <RefreshCw size={16} strokeWidth={1.5} /> Reset site
        </button>
        {onNavigate && (
          <button
            className="btn ghost sm"
            onClick={() => {
              onClose();
              onNavigate('feverdream://settings#shields');
            }}
          >
            <SlidersHorizontal size={16} strokeWidth={1.5} /> Global settings
          </button>
        )}
      </div>
    </div>
  );
}

function ToggleRow({ label, desc, checked, onChange, disabled }: { label: string; desc: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <div className="panel-row" style={{ opacity: disabled ? 0.5 : 1 }}>
      <div style={{ minWidth: 0 }}>
        <div className="toggle-row-label">{label}</div>
        <div className="toggle-row-desc">{desc}</div>
      </div>
      <button
        className={cx('switch', checked && 'on')}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        role="switch"
        aria-checked={checked}
        aria-label={label}
      />
    </div>
  );
}
