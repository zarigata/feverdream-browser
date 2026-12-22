import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const src = (p: string) => fs.readFileSync(path.join(__dirname, '../src', p), 'utf8');
const css = src('renderer/styles/base.css');
const rule = (sel: string) => {
  const i = css.indexOf(`${sel} {`);
  expect(i, `missing rule ${sel}`).toBeGreaterThanOrEqual(0);
  return css.slice(i, css.indexOf('}', i));
};

describe('chrome popovers fit short windows', () => {
  it('popovers and suggestions cap to the space below the measured strip', () => {
    expect(rule('.fd-chrome-doc .popover')).toMatch(/max-height:\s*calc\(var\(--fd-win-h[^)]*\)\s*-\s*var\(--fd-chrome-h[^)]*\)\s*-\s*16px\)/);
    expect(rule('.fd-chrome-doc .popover')).toMatch(/overflow-y:\s*auto/);
    expect(rule('.fd-chrome-doc .suggestions')).toMatch(/max-height:\s*min\(392px,\s*calc\(var\(--fd-win-h/);
  });

  it('tab menu caps from its own top edge', () => {
    expect(src('renderer/chrome/TabStrip.tsx')).toMatch(/maxHeight: `min\(480px, calc\(var\(--fd-win-h, 100000px\) - \$\{at\.y \+ 8\}px\)\)`/);
  });

  it('main pushes the window height on change and after every chrome reload', () => {
    const w = src('main/windows.ts');
    expect(w).toMatch(/rec\.sentWindowHeight !== height[\s\S]{0,120}webContents\.send\(IPC\.chromeWindowHeight, height\)/);
    expect(w).toMatch(/\.on\('did-finish-load', \(\) => void \(rec\.sentWindowHeight = 0\)\)/);
    expect(src('renderer/chrome/chromeMetrics.ts')).toMatch(/onWindowHeight\([\s\S]*--fd-win-h/);
  });
});
