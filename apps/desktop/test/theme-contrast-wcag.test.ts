import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { THEMES } from '../src/renderer/lib/themes';

const css = fs.readFileSync(path.join(__dirname, '../src/renderer/styles/base.css'), 'utf8');

function tokens(id: string): Record<string, string> {
  const start = css.indexOf(`[data-theme='${id}'] {`);
  expect(start, id).toBeGreaterThanOrEqual(0);
  const block = css.slice(start, css.indexOf('\n}', start));
  return Object.fromEntries([...block.matchAll(/(--fd-[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}

/** WCAG 2.x relative luminance / contrast, computed independently of themes.ts. */
const rgb = (hex: string) => { const h = hex.replace('#', ''); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255); };
const lum = (hex: string) => { const [r, g, b] = rgb(hex).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

const BACKGROUNDS = ['--fd-bg', '--fd-bg-elev', '--fd-bg-elev2', '--fd-surface'];
const TEXT = ['--fd-text', '--fd-text-dim', '--fd-text-faint', '--fd-accent-ink', '--fd-good', '--fd-warn', '--fd-bad'];

describe('theme text contrast (WCAG AA 4.5:1 for normal text, 3:1 for focus ring)', () => {
  for (const theme of THEMES) {
    it(theme.id, () => {
      const t = tokens(theme.id);
      const fails: string[] = [];
      for (const fg of TEXT) for (const bg of BACKGROUNDS) {
        if (!/^#[0-9a-f]{6}$/i.test(t[fg] ?? '') || !/^#[0-9a-f]{6}$/i.test(t[bg] ?? '')) continue;
        const c = contrast(t[fg], t[bg]);
        if (c < 4.5) fails.push(`${fg} ${t[fg]} on ${bg} ${t[bg]} = ${c.toFixed(2)}`);
      }
      if (t['--fd-accent-contrast'] && t['--fd-accent']) {
        const c = contrast(t['--fd-accent-contrast'], t['--fd-accent']);
        if (c < 4.5) fails.push(`--fd-accent-contrast on --fd-accent = ${c.toFixed(2)}`);
      }
      const f = contrast(t['--fd-focus'], t['--fd-bg']);
      if (f < 3) fails.push(`--fd-focus on --fd-bg = ${f.toFixed(2)}`);
      expect(fails).toEqual([]);
    });
  }

  it('error text uses a defined token, never an off-theme fallback colour', () => {
    const src = ['pages/Settings.tsx'].map((f) => fs.readFileSync(path.join(__dirname, '../src/renderer', f), 'utf8')).join('\n');
    expect(src).not.toMatch(/var\(--fd-danger/);
  });
});
