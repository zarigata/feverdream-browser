import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

// Real-app E2E (variation 111): a download from an http:// site reached the Downloads page
// live, but the header read "1 files" and the tab strip logged a CSP renderer:error for
// http://…/favicon.ico (chrome img-src allows only 'self' data: https: feverdream:).
vi.stubGlobal('window', { feverdream: {} });
const fdPath = '../src/renderer/lib/fd';
const { faviconForUrl } = (await import(/* @vite-ignore */ fdPath)) as { faviconForUrl: (url: string, given?: string | null) => string | null };
const csp = fs.readFileSync(path.join(__dirname, '../src/shared/csp.ts'), 'utf8');

describe('favicons only use sources the chrome CSP allows', () => {
  it('img-src still excludes plain http', () => {
    expect(csp).toMatch(/img-src 'self' data: https: feverdream:;/);
  });
  it('http pages and http icons fall back to the built-in icon', () => {
    expect(faviconForUrl('http://127.0.0.1:8080/')).toBeNull();
    expect(faviconForUrl('https://a.example/', 'http://a.example/i.png')).toBe('https://a.example/favicon.ico');
    expect(faviconForUrl('http://a.example/', 'http://a.example/i.png')).toBeNull();
  });
  it('https and data icons still load', () => {
    expect(faviconForUrl('https://a.example/x')).toBe('https://a.example/favicon.ico');
    expect(faviconForUrl('http://a.example/', 'https://cdn.example/i.png')).toBe('https://cdn.example/i.png');
    expect(faviconForUrl('https://a.example/', 'data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
    expect(faviconForUrl('feverdream://settings')).toBeNull();
  });
});

describe('downloads header count', () => {
  const page = fs.readFileSync(path.join(__dirname, '../src/renderer/pages/Downloads.tsx'), 'utf8');
  it('uses singular for one file', () => {
    expect(page).toContain("{items.length} file{items.length === 1 ? '' : 's'} · saved directly to disk");
  });
});
