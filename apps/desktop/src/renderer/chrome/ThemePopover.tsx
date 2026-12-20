import { useState } from 'react';
import { Check, RotateCcw } from 'lucide-react';
import type { Settings } from '@shared/types';
import { fd } from '../lib/fd';
import { THEMES, resolveThemeId, themeDef, type ThemeId } from '../lib/themes';

interface Props {
  settings: Settings | null;
  onClose: () => void;
  onChanged?: (s: Settings) => void;
}

export function ThemePopover({ settings, onClose, onChanged }: Props) {
  const [pending, setPending] = useState(false);
  if (!settings) return null;
  const current = resolveThemeId(settings.themeId);
  const hasCustom = !!settings.accentColor && /^#[0-9a-fA-F]{6}$/.test(settings.accentColor);
  const defaultAccent = themeDef(current).accent;

  const apply = async (patch: Partial<Settings>) => {
    setPending(true);
    try {
      const next = await fd.settings.set(patch);
      onChanged?.(next);
    } finally {
      setPending(false);
    }
  };

  const pickTheme = (id: ThemeId) => {
    // Selecting a theme clears a custom accent so the theme's own accent applies.
    void apply({ themeId: id, accentColor: '' });
  };

  return (
    <div className="popover theme-popover" role="dialog" aria-label="Theme and accent" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div className="panel-row" style={{ marginBottom: 10 }}>
        <div className="panel-title">Theme</div>
        <span className="faint" style={{ fontSize: 11 }}>
          {THEMES.length} built in
        </span>
      </div>
      <div className="theme-popover-grid" role="group" aria-label="Themes">
        {THEMES.map((t) => (
          <button
            key={t.id}
            className={`theme-swatch ${current === t.id && !hasCustom ? 'active' : ''} ${current === t.id ? 'current' : ''}`}
            data-theme={t.id}
            disabled={pending}
            onClick={() => pickTheme(t.id)}
            title={t.summary}
            aria-pressed={current === t.id}
          >
            <span className="ramp" aria-hidden="true">
              <span className="ramp-bg" />
              <span className="ramp-elev" />
              <span className="ramp-raised" />
              <span className="ramp-accent" />
            </span>
            <span className="theme-swatch-name">{t.name}</span>
            {current === t.id && <Check size={16} strokeWidth={1.5} className="theme-swatch-check" />}
          </button>
        ))}
      </div>

      <div className="divider" />

      <div className="panel-row" style={{ marginBottom: 10 }}>
        <div>
          <div className="toggle-row-label">Accent</div>
          <div className="toggle-row-desc">Overrides the theme accent</div>
        </div>
        <div className="row" style={{ gap: 6 }}>
          <input
            type="color"
            value={hasCustom ? settings.accentColor : defaultAccent}
            disabled={pending}
            onChange={(e) => void apply({ accentColor: e.target.value })}
            aria-label="Accent color"
            className="color-input"
          />
          <button className="btn ghost sm" disabled={pending || !hasCustom} onClick={() => void apply({ accentColor: '' })} title="Reset accent to theme default">
            <RotateCcw size={16} strokeWidth={1.5} /> Reset
          </button>
        </div>
      </div>

      <div className="panel-row">
        <div>
          <div className="toggle-row-label">Density</div>
          <div className="toggle-row-desc">Chrome size</div>
        </div>
        <div className="segmented" role="group" aria-label="Density">
          {(['compact', 'comfortable', 'spacious'] as const).map((d) => (
            <button key={d} className={settings.density === d ? 'on' : ''} disabled={pending} onClick={() => void apply({ density: d })}>
              {d[0].toUpperCase() + d.slice(1)}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
