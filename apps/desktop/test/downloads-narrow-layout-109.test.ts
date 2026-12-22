import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

// Measured in the real app via CDP (variation 109), 5 seeded rows at 420px: the table was
// 1018px wide in a 362px card and the File/Status columns scrolled out of view. After:
// 362/362, visible headers File|Status|Actions, no overflow, all buttons >= 24px.
const css = fs.readFileSync(path.join(__dirname, '../src/renderer/styles/base.css'), 'utf8');
const page = fs.readFileSync(path.join(__dirname, '../src/renderer/pages/Downloads.tsx'), 'utf8');

describe('downloads page at narrow widths', () => {
  it('hides the icon, size and started columns under 640px, keeps name/status/actions', () => {
    expect(css).toMatch(/@media \(max-width: 640px\) \{\s*table\.dl-list \.dl-secondary \{ display: none; \}/);
    expect(page.match(/<table className="list dl-list">/g)).toHaveLength(2);
    expect(page).toContain('<th className="dl-secondary" />');
    expect(page).toContain('<th className="dl-secondary">Size</th>');
    expect(page).toContain('<th className="dl-secondary">Started</th>');
    expect(page.match(/<td className="[^"]*dl-secondary/g)).toHaveLength(3);
    expect(page).toMatch(/<th>File<\/th>\s*<th>Status<\/th>/);
  });
  it('file name and URL shrink with the viewport instead of fixing the column width', () => {
    expect(page).toContain(`className="row-title" style={{ maxWidth: 'min(360px, 30vw)' }}`);
    expect(page).toContain(`className="row-sub" style={{ maxWidth: 'min(420px, 30vw)' }}`);
  });
});
