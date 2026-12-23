import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

// Measured in the real app via CDP (variation 117), toolbar panel with 5 seeded rows at
// 420px: panel rect x=-62..338, five Open/Retry buttons off-screen; Escape left focus on
// BODY. After: x=8..408, nothing off-screen, Escape returns focus to the Downloads button.
const css = fs.readFileSync(path.join(__dirname, '../src/renderer/styles/base.css'), 'utf8');
const panel = fs.readFileSync(path.join(__dirname, '../src/renderer/chrome/DownloadPanel.tsx'), 'utf8');

describe('toolbar download panel in a narrow window', () => {
  it('caps its width to the viewport and drops the base popover min-width', () => {
    expect(css).toMatch(/\.download-popover \{\s*width: min\(400px, calc\(100vw - 16px\)\);\s*min-width: 0;/);
  });
  it('shifts itself back inside the left edge on mount and resize', () => {
    expect(panel).toContain('<div ref={ref} className="popover download-popover"');
    expect(panel).toContain("const shift = Math.max(0, 8 - el.getBoundingClientRect().left);");
    expect(panel).toContain("window.addEventListener('resize', fit);");
    expect(panel).toContain("return () => window.removeEventListener('resize', fit);");
  });
  it('returns focus to the opener when closing leaves focus on the body', () => {
    expect(panel).toContain('const opener = document.activeElement as HTMLElement | null;');
    expect(panel).toMatch(/opener\?\.isConnected && \(!document\.activeElement \|\| document\.activeElement === document\.body\)\) opener\.focus\(\)/);
  });
});
