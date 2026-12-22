import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { stepZoom, ZOOM_PRESETS } from '../src/shared/zoom';

// Independent oracle: Chromium kPresetZoomFactors (components/zoom/page_zoom_constants.cc).
const CHROMIUM = [0.25, 0.333, 0.5, 0.666, 0.75, 0.8, 0.9, 1.0, 1.1, 1.25, 1.5, 1.75, 2.0, 2.5, 3.0, 4.0, 5.0];

describe('zoom stepping on the Chromium preset ladder (variation 59)', () => {
  it('presets match Chromium to 3 decimals', () => {
    expect(ZOOM_PRESETS.map((z) => Math.floor(z * 1000) / 1000)).toEqual(CHROMIUM);
  });

  it('min boundary: below / at / above 0.25', () => {
    expect([0.24, 0.25, 0.26].map((z) => stepZoom(z, -1))).toEqual([0.25, 0.25, 0.25]);
    expect(stepZoom(0.24, 1)).toBe(0.25);
    expect(stepZoom(0.25, 1)).toBeCloseTo(1 / 3, 12);
    expect(stepZoom(0.26, 1)).toBeCloseTo(1 / 3, 12);
  });

  it('max boundary: below / at / above 5', () => {
    expect([4.99, 5, 5.01].map((z) => stepZoom(z, 1))).toEqual([5, 5, 5]);
    expect([4.99, 5, 5.01].map((z) => stepZoom(z, -1))).toEqual([4, 4, 5]);
  });

  it('float noise around 1.0 snaps to the neighbouring preset, not back to ~1', () => {
    for (const z of [1 - 1e-12, 1, 1 + 1e-12]) {
      expect(stepZoom(z, 1)).toBe(1.1);
      expect(stepZoom(z, -1)).toBe(0.9);
    }
    expect(stepZoom(NaN, 1)).toBe(1.1);
    expect(stepZoom(3.7, 0)).toBe(1);
  });

  it('1 -> max -> min -> 1 walks the same ladder both ways and passes through 1.0', () => {
    let z = 1; const up = [z];
    while (z < 5) { z = stepZoom(z, 1); up.push(z); }
    const down = [z];
    while (z > 0.25) { z = stepZoom(z, -1); down.push(z); }
    expect(down.includes(1)).toBe(true);
    expect([...down].reverse().slice(down.length - up.length)).toEqual(up);
    const back = [z];
    while (z < 1) { z = stepZoom(z, 1); back.push(z); }
    expect(back.at(-1)).toBe(1);
    expect(up.length + down.length + back.length - 3).toBe(9 + 16 + 7);
  });

  it('in-page shortcut and chrome UI both use stepZoom (no divergent 1.1 multipliers)', () => {
    const tab = fs.readFileSync(path.join(__dirname, '../src/main/tab.ts'), 'utf8');
    const ui = fs.readFileSync(path.join(__dirname, '../src/renderer/chrome/ChromeApp.tsx'), 'utf8');
    expect(tab).toContain('stepZoom(this.zoomFactor, dir)');
    expect(ui.match(/stepZoom\(/g)?.length).toBe(2);
    expect(/\*\s*1\.1\b|\/\s*1\.1\b/.test(tab + ui)).toBe(false);
  });
});
