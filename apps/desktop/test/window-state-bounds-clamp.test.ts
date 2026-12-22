import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StateFile } from '../src/main/state';

// Replica of WindowManager.initialBounds' pure clamping (windows.ts:107-119),
// minus the Electron `screen` calls (deferred headless). The display-clamp
// step (Math.min against primary workArea) is modelled with a fake primary.
function clampBounds(saved: Partial<{ x: number; y: number; width: number; height: number }>, primary = { width: 1920, height: 1080 }) {
  const width = Math.max(760, saved.width || 1320);
  const height = Math.max(480, saved.height || 860);
  return { width: Math.min(width, primary.width), height: Math.min(height, primary.height) };
}

describe('PersistedWindowState bounds (StateFile + initialBounds clamp)', () => {
  it('StateFile round-trips hand-edited values without normalization', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-ws-'));
    const p = path.join(dir, 'window-state.json');
    fs.writeFileSync(p, JSON.stringify({ width: -1, height: 0, x: 99999, y: -99999 }));
    // No migrate hook: raw values come back verbatim (clamping is the caller's job).
    expect(new StateFile(p, { width: 1320, height: 860 }).get()).toEqual({ width: -1, height: 0, x: 99999, y: -99999 });
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('clamp: -1, 0, +1 and oversized dimensions', () => {
    expect(clampBounds({})).toEqual({ width: 1320, height: 860 }); // defaults
    expect(clampBounds({ width: -1, height: -1 })).toEqual({ width: 760, height: 480 });
    expect(clampBounds({ width: 0, height: 0 })).toEqual({ width: 1320, height: 860 }); // 0 is falsy -> default
    expect(clampBounds({ width: 1, height: 1 })).toEqual({ width: 760, height: 480 });
    expect(clampBounds({ width: 759, height: 479 })).toEqual({ width: 760, height: 480 }); // -1 below min
    expect(clampBounds({ width: 760, height: 480 })).toEqual({ width: 760, height: 480 }); // exactly at min
    expect(clampBounds({ width: 761, height: 481 })).toEqual({ width: 761, height: 481 }); // +1 above min
    expect(clampBounds({ width: 5000, height: 4000 })).toEqual({ width: 1920, height: 1080 }); // display cap
    expect(clampBounds({ width: 1920, height: 1080 })).toEqual({ width: 1920, height: 1080 }); // exactly at cap
    expect(clampBounds({ width: 1921, height: 1081 })).toEqual({ width: 1920, height: 1080 }); // +1 over cap
  });

  it('x/y visibility: 120px horizontal / 80px vertical margin thresholds at -1/0/+1', () => {
    // Replica of windows.ts:110-116. A display workArea at the origin.
    const displays = [{ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }];
    const visible = (x: number, y: number) =>
      displays.some((d) => {
        const a = d.workArea;
        return x + 120 > a.x && x < a.x + a.width - 120 && y + 80 > a.y && y < a.y + a.height - 80;
      });
    // Left edge: x + 120 > 0  =>  x > -120.  -119 passes, -120 fails.
    expect(visible(-119, 0)).toBe(true);
    expect(visible(-120, 0)).toBe(false); // exactly -120: not > 0
    expect(visible(-121, 0)).toBe(false);
    // Right edge: x < 1920 - 120 = 1800.  1799 passes, 1800 fails.
    expect(visible(1799, 0)).toBe(true);
    expect(visible(1800, 0)).toBe(false);
    expect(visible(1801, 0)).toBe(false);
    // Top edge: y + 80 > 0  =>  y > -80.  -79 passes, -80 fails.
    expect(visible(0, -79)).toBe(true);
    expect(visible(0, -80)).toBe(false);
    expect(visible(0, -81)).toBe(false);
    // Bottom edge: y < 1080 - 80 = 1000.  999 passes, 1000 fails.
    expect(visible(0, 999)).toBe(true);
    expect(visible(0, 1000)).toBe(false);
    expect(visible(0, 1001)).toBe(false);
    // Well inside, and far outside on both axes.
    expect(visible(100, 100)).toBe(true);
    expect(visible(99999, 99999)).toBe(false);
  });

  it('corrupt window-state file falls back to defaults, then clamps cleanly', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-ws-'));
    const p = path.join(dir, 'window-state.json');
    fs.writeFileSync(p, '{broken');
    const saved = new StateFile(p, { width: 1320, height: 860 }).get();
    expect(saved).toEqual({ width: 1320, height: 860 });
    expect(clampBounds(saved)).toEqual({ width: 1320, height: 860 });
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
