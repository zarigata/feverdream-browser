// Theme registry shared by chrome, rail, mini player and internal pages.
// Token values live in styles/base.css under [data-theme='<id>']; previews
// scope themselves with the same attribute so there is one source of truth.

export type ThemeId =
  | 'midnight-studio'
  | 'paper-editorial'
  | 'nord-frost'
  | 'monokai-terminal'
  | 'solarized-dark'
  | 'porcelain-light';

export interface ThemeDef {
  id: ThemeId;
  name: string;
  mode: 'dark' | 'light';
  accent: string;
  summary: string;
}

export const THEMES: ThemeDef[] = [
  { id: 'midnight-studio', name: 'Midnight Studio', mode: 'dark', accent: '#ff5d8f', summary: 'Warm graphite, rose signal' },
  { id: 'paper-editorial', name: 'Paper Editorial', mode: 'light', accent: '#c2410c', summary: 'Warm paper, burnt orange' },
  { id: 'nord-frost', name: 'Nord Frost', mode: 'dark', accent: '#88c0d0', summary: 'Slate ink, frost cyan' },
  { id: 'monokai-terminal', name: 'Monokai Terminal', mode: 'dark', accent: '#f08d24', summary: 'Warm charcoal, amber' },
  { id: 'solarized-dark', name: 'Solarized Dark', mode: 'dark', accent: '#47b2a9', summary: 'Deep teal, sea green' },
  { id: 'porcelain-light', name: 'Porcelain Light', mode: 'light', accent: '#2563eb', summary: 'Cool white, cobalt' },
];

const ALIASES: Record<string, ThemeId> = {
  midnight: 'midnight-studio',
  'feverdream-default': 'midnight-studio',
  'gx-neon': 'midnight-studio',
  'neon-rift': 'midnight-studio',
  'paper-light': 'paper-editorial',
};

export function resolveThemeId(themeId: string | null | undefined): ThemeId {
  if (!themeId) return 'midnight-studio';
  if (THEMES.some((t) => t.id === themeId)) return themeId as ThemeId;
  return ALIASES[themeId] ?? 'midnight-studio';
}

export function themeDef(themeId: string | null | undefined): ThemeDef {
  const id = resolveThemeId(themeId);
  return THEMES.find((t) => t.id === id) ?? THEMES[0];
}

/* ---------------------------- contrast math ---------------------------- */

function parseHex(hex: string): [number, number, number] | null {
  let h = hex.replace('#', '').trim();
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  if (!/^[0-9a-fA-F]{6}$/.test(h)) return null;
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

function toHex(rgb: [number, number, number]): string {
  return `#${rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
}

export function blendHex(fg: string, bg: string, alpha: number): string | null {
  const f = parseHex(fg);
  const b = parseHex(bg);
  if (!f || !b) return null;
  return toHex([f[0] * alpha + b[0] * (1 - alpha), f[1] * alpha + b[1] * (1 - alpha), f[2] * alpha + b[2] * (1 - alpha)]);
}

function luminance(rgb: [number, number, number]): number {
  const [r, g, b] = rgb.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: string, b: string): number {
  const pa = parseHex(a);
  const pb = parseHex(b);
  if (!pa || !pb) return 0;
  const la = luminance(pa);
  const lb = luminance(pb);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Ink that reads on top of an accent fill (used for primary buttons). */
export function inkOnAccent(accent: string): string {
  return contrastRatio(accent, '#141415') >= contrastRatio(accent, '#ffffff') ? '#141415' : '#ffffff';
}

/** Accent safe to use as text on the theme's surfaces; nudged toward the text color when needed. */
export function readableAccent(accent: string, surface: string, text: string): string {
  if (contrastRatio(accent, surface) >= 4.5) return accent;
  const a = parseHex(accent);
  const t = parseHex(text);
  if (!a || !t) return accent;
  for (let step = 1; step <= 10; step++) {
    const mix = step / 10;
    const candidate = toHex([a[0] + (t[0] - a[0]) * mix, a[1] + (t[1] - a[1]) * mix, a[2] + (t[2] - a[2]) * mix]);
    if (contrastRatio(candidate, surface) >= 4.5) return candidate;
  }
  return text;
}
