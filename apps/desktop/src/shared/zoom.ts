// Zoom stepping on Chromium's preset ladder, shared by in-page shortcuts and
// the chrome UI so both land on the same factors and always pass through 1.0.
export const ZOOM_PRESETS = [0.25, 1 / 3, 0.5, 2 / 3, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5] as const;
export const ZOOM_MIN = ZOOM_PRESETS[0];
export const ZOOM_MAX = ZOOM_PRESETS[ZOOM_PRESETS.length - 1];

const EPS = 1e-3;

/** dir > 0: next preset above; dir < 0: next preset below; 0: reset to 1. */
export function stepZoom(current: number, dir: number): number {
  if (dir === 0) return 1;
  const cur = Number.isFinite(current) ? current : 1;
  if (dir > 0) return ZOOM_PRESETS.find((z) => z > cur + EPS) ?? ZOOM_MAX;
  for (let i = ZOOM_PRESETS.length - 1; i >= 0; i--) if (ZOOM_PRESETS[i] < cur - EPS) return ZOOM_PRESETS[i];
  return ZOOM_MIN;
}
