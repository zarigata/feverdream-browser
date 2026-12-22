import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

// Measured in the real app via CDP (variation 93), four groups incl. 40-char names:
// before the fix the trailing hint shrank to one word per line and the group bar
// grew to 193px (chrome 341px); the chip toggle was a 17px target. After: bar 49px
// incl. scrollbar, names ellipsised at 180px, every control >= 24px.
const css = fs.readFileSync(path.join(__dirname, '../src/renderer/styles/base.css'), 'utf8');
const bar = fs.readFileSync(path.join(__dirname, '../src/renderer/chrome/GroupBar.tsx'), 'utf8');
const block = (sel: string) => { const m = css.match(new RegExp(`(^|\\n)${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`)); return m ? m[2] : ''; };

describe('group bar at narrow widths with long names', () => {
  it('bar items never shrink or wrap (the bar scrolls instead of growing taller)', () => {
    expect(block('.groupbar')).toMatch(/overflow-x:\s*auto/);
    expect(block('.groupbar > *')).toMatch(/flex:\s*0 0 auto/);
    expect(block('.groupbar > *')).toMatch(/white-space:\s*nowrap/);
  });
  it('long names are capped with an ellipsis and the full name stays in the tooltip', () => {
    expect(block('.group-chip-name')).toMatch(/max-width:\s*180px/);
    expect(block('.group-chip-name')).toMatch(/text-overflow:\s*ellipsis/);
    expect(block('.group-chip-name')).toMatch(/overflow:\s*hidden/);
    expect(bar).toContain('<span className="group-chip-name">{g.name}</span>');
    expect(bar).toMatch(/title=\{`\$\{g\.collapsed \? 'Expand' : 'Collapse'\} group “\$\{g\.name\}”`\}/);
  });
  it('chip toggle is at least a 24px hit target', () => {
    expect(block('.group-chip-main')).toMatch(/min-height:\s*24px/);
  });
});
