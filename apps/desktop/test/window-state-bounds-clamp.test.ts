import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StateFile } from '../src/main/state';

// Replica of WindowManager.initialBounds' pure clamping (windows.ts:107-119),
// minus the Electron `screen` calls (deferred headless). The display-clamp
// step (Math.min against primary workArea) is modelled with a fake primary.
function clampBounds(saved: Partial<{ x: number; y: number; width: number; height: number }>, primary = { width: 1920, height: 1080 }) {
  const width = Math.max(940, saved.width || 1320);
  const height = Math.max(600, saved.height || 860);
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
    expect(clampBounds({ width: -1, height: -1 })).toEqual({ width: 940, height: 600 });
    expect(clampBounds({ width: 0, height: 0 })).toEqual({ width: 1320, height: 860 }); // 0 is falsy -> default
    expect(clampBounds({ width: 1, height: 1 })).toEqual({ width: 940, height: 600 });
    expect(clampBounds({ width: 939, height: 599 })).toEqual({ width: 940, height: 600 }); // -1 below min
    expect(clampBounds({ width: 940, height: 600 })).toEqual({ width: 940, height: 600 }); // exactly at min
    expect(clampBounds({ width: 941, height: 601 })).toEqual({ width: 941, height: 601 }); // +1 above min
    expect(clampBounds({ width: 5000, height: 4000 })).toEqual({ width: 1920, height: 1080 }); // display cap
    expect(clampBounds({ width: 1920, height: 1080 })).toEqual({ width: 1920, height: 1080 }); // exactly at cap
    expect(clampBounds({ width: 1921, height: 1081 })).toEqual({ width: 1920, height: 1080 }); // +1 over cap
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
