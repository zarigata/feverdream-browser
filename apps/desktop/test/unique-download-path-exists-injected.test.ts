import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { uniqueDownloadPath } from '../src/main/security';

describe('uniqueDownloadPath injected-fs parity with Rust download.rs', () => {
  it('free name returned as-is; collisions increment from 1', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dl-par-'));
    expect(uniqueDownloadPath(dir, 'f.zip')).toBe(path.join(dir, 'f.zip'));
    fs.writeFileSync(path.join(dir, 'f.zip'), '');
    fs.writeFileSync(path.join(dir, 'f (1).zip'), '');
    fs.writeFileSync(path.join(dir, 'f (2).zip'), '');
    expect(uniqueDownloadPath(dir, 'f.zip')).toBe(path.join(dir, 'f (3).zip'));
  });

  it('extensionless and trailing-dot names', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dl-par2-'));
    fs.writeFileSync(path.join(dir, 'README'), '');
    expect(path.basename(uniqueDownloadPath(dir, 'README'))).toBe('README (1)');
    fs.writeFileSync(path.join(dir, 'f.'), '');
    expect(path.basename(uniqueDownloadPath(dir, 'f.'))).toBe('f (1).');
  });

  it('leading-dot-only name becomes extensionless "zip", not a hidden file', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dl-par3-'));
    expect(path.basename(uniqueDownloadPath(dir, '.zip'))).toBe('zip');
    expect(path.basename(uniqueDownloadPath(dir, '.hidden'))).toBe('hidden');
  });

  it('1000 numbered slots then timestamp fallback; repeated calls stay distinct', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dl-par4-'));
    fs.writeFileSync(path.join(dir, 'f.zip'), '');
    for (let i = 1; i <= 999; i++) fs.writeFileSync(path.join(dir, `f (${i}).zip`), '');
    expect(path.basename(uniqueDownloadPath(dir, 'f.zip'))).toBe('f (1000).zip');
    fs.writeFileSync(path.join(dir, 'f (1000).zip'), '');
    const first = path.basename(uniqueDownloadPath(dir, 'f.zip'));
    expect(first).toMatch(/^f-\d+\.zip$/);
    const second = path.basename(uniqueDownloadPath(dir, 'f.zip'));
    expect(second).toMatch(/^f-\d+\.zip$/);
    expect(second).not.toBe(first);
  });
});
