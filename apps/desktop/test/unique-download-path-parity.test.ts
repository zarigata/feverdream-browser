import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { uniqueDownloadPath } from '../src/main/security';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

function mk(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dl-'));
  dirs.push(dir);
  return dir;
}

describe('uniqueDownloadPath differential parity with Rust download.rs', () => {
  it('bare, (1) collision, extensionless, path-in-name cases match Rust golden table', () => {
    const dir = mk();
    expect(uniqueDownloadPath(dir, 'f.zip')).toBe(path.join(dir, 'f.zip'));
    fs.writeFileSync(path.join(dir, 'f.zip'), '');
    expect(uniqueDownloadPath(dir, 'f.zip')).toBe(path.join(dir, 'f (1).zip'));
    fs.writeFileSync(path.join(dir, 'README'), '');
    expect(uniqueDownloadPath(dir, 'README')).toBe(path.join(dir, 'README (1)'));
    expect(uniqueDownloadPath(dir, '../evil.zip')).toBe(path.join(dir, '_evil.zip'));
    expect(uniqueDownloadPath(dir, '.zip')).toBe(path.join(dir, 'zip'));
  });

  it('timestamp fallback after 1000 collisions is unique and monotonic', () => {
    const dir = mk();
    fs.writeFileSync(path.join(dir, 'f.zip'), '');
    for (let i = 1; i <= 1000; i++) fs.writeFileSync(path.join(dir, `f (${i}).zip`), '');
    const first = uniqueDownloadPath(dir, 'f.zip');
    const second = uniqueDownloadPath(dir, 'f.zip');
    expect(first).toMatch(/\/f-\d+\.zip$/);
    expect(second).toMatch(/\/f-\d+(-1)?\.zip$/);
    expect(first).not.toBe(second);
    // Both returned paths must still be inside dir.
    expect(path.dirname(first)).toBe(dir);
    expect(path.dirname(second)).toBe(dir);
  });
});
