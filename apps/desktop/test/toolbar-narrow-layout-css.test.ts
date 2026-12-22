import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

// Measured in the real app via CDP (variation 61): before the fix the omnibox
// spilled over Downloads..Settings below ~690px chrome width (rail flyouts can
// shrink the chrome view to 280px). These pins keep the fixed rules in place.
const css = fs.readFileSync(path.join(__dirname, '../src/renderer/styles/base.css'), 'utf8');
const app = fs.readFileSync(path.join(__dirname, '../src/renderer/chrome/ChromeApp.tsx'), 'utf8');
const block = (sel: string) => { const m = css.match(new RegExp(`(^|\\n)${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`)); return m ? m[2] : ''; };

describe('toolbar at narrow chrome widths', () => {
  it('omnibox has an explicit floor and the input does not impose its intrinsic width', () => {
    expect(block('.omnibox')).toMatch(/min-width:\s*96px/);
    expect(block('.omnibox input')).toMatch(/width:\s*0;/);
  });
  it('omnibox wrappers cannot shrink below their content (that is what let it overlap buttons)', () => {
    expect(block('.omnibox-wrap')).not.toMatch(/min-width:\s*0/);
    expect(block('.omnibox-row')).not.toMatch(/min-width:\s*0/);
  });
  it('secondary buttons drop in tiers; Downloads, Settings and Command palette are never tiered', () => {
    expect(css).toMatch(/@media \(max-width: 640px\)\s*\{\s*\.toolbar \.tb-tier1 \{ display: none; \}/);
    expect(css).toMatch(/@media \(max-width: 520px\)\s*\{\s*\.toolbar \.tb-tier2 \{ display: none; \}/);
    expect(css).toMatch(/@media \(max-width: 440px\)\s*\{\s*\.toolbar \.tb-tier3 \{ display: none; \}/);
    for (const l of ['History', 'Passwords', 'Mods', 'Performance']) expect(app).toContain(`className="icon-btn tb-tier1" title="${l}"`);
    expect(app).toContain('className="icon-btn tb-tier2" title="New private window"');
    expect(app).toContain('<div className="popover-anchor tb-tier3">');
    for (const l of ['Downloads', 'Settings', 'Command palette']) expect(app).not.toMatch(new RegExp(`tb-tier\\d"[^>]*aria-label="${l}"`));
  });
});
