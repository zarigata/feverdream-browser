import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { launchUrlArg } from '../src/shared/url';

describe('launch argv URL (first instance and second-instance share one rule)', () => {
  it('picks the first http(s)/feverdream URL, ignores flags, paths and other schemes', () => {
    expect(launchUrlArg(['/Applications/FeverDream', 'https://a.example/'])).toBe('https://a.example/');
    expect(launchUrlArg(['electron', 'dist/main/index.cjs', 'HTTP://B.example/x'])).toBe('HTTP://B.example/x');
    expect(launchUrlArg(['app', '--flag=https://c.example/', 'feverdream://settings'])).toBe('feverdream://settings');
    expect(launchUrlArg(['app', 'javascript:alert(1)', 'file:///etc/passwd', 'data:text/html,x', 'ftp://x/'])).toBeNull();
    expect(launchUrlArg(['app', 'https://first.example/', 'https://second.example/'])).toBe('https://first.example/');
    expect(launchUrlArg([])).toBeNull();
    expect(launchUrlArg(['app', ' https://space.example/'])).toBeNull();
  });

  it('boot opens the argv URL (new window or new active tab after restore); second-instance uses the same helper', () => {
    const src = fs.readFileSync(path.join(__dirname, '../src/main/index.ts'), 'utf8');
    expect(src).toContain('const launchUrl = launchUrlArg(process.argv);');
    expect(src).toContain('await windows.create(launchUrl ? { url: launchUrl } : {});');
    expect(src).toContain('await context.tabs.create(firstWindow, { url: launchUrl, active: true });');
    expect(src).toContain('const urlArg = launchUrlArg(argv);');
  });
});
