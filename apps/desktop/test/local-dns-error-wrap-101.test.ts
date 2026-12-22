import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

// Measured in the real app via CDP (variation 101): a rules line with a 300-char hostname
// produced `Line 1: invalid hostname "xxx…"` that ran past the card edge at 1264px and 420px.
const src = fs.readFileSync(path.join(__dirname, '../src/renderer/pages/Settings.tsx'), 'utf8');

describe('local DNS rule errors at any width', () => {
  it('error lines wrap long unbroken hostnames instead of overflowing the card', () => {
    const errorLine = src.match(/parsed\.errors\.slice\(0, 5\)\.map\(\(e\) => \(\s*<div [^>]*>/);
    expect(errorLine?.[0]).toMatch(/overflowWrap: 'anywhere'/);
  });
});
