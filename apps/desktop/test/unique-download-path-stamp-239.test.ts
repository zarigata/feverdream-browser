import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { uniqueDownloadPath } from '../src/main/security';

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dl-')); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('uniqueDownloadPath stamp fallback', () => {
  it('free name returned as-is; leading dots stripped; slash → underscore', () => {
    expect(path.basename(uniqueDownloadPath(dir, 'report.pdf'))).toBe('report.pdf');
    expect(path.basename(uniqueDownloadPath(dir, '..hidden'))).toBe('hidden');
    expect(path.basename(uniqueDownloadPath(dir, 'a/b\\c.txt'))).toBe('a_b_c.txt');
    expect(path.basename(uniqueDownloadPath(dir, '...'))).toBe('download');
    expect(path.basename(uniqueDownloadPath(dir, ''))).toBe('download');
  });

  it('numbered collisions 1..1000, then timestamp fallback; second fallback monotonic', () => {
    fs.writeFileSync(path.join(dir, 'file.txt'), '');
    expect(path.basename(uniqueDownloadPath(dir, 'file.txt'))).toBe('file (1).txt');
    for (let i = 1; i <= 1000; i++) fs.writeFileSync(path.join(dir, `file (${i}).txt`), '');
    const first = uniqueDownloadPath(dir, 'file.txt');
    expect(path.basename(first)).toMatch(/^file-\d+\.txt$/);
    // Occupy that stamp too: next call must not return the same name.
    fs.writeFileSync(first, '');
    const second = uniqueDownloadPath(dir, 'file.txt');
    expect(second).not.toBe(first);
    const a = Number(path.basename(first).slice('file-'.length, -'.txt'.length));
    const b = Number(path.basename(second).slice('file-'.length, -'.txt'.length));
    expect(b).toBeGreaterThan(a);
  });

  it('extensionless and dot-only base handling', () => {
    fs.writeFileSync(path.join(dir, 'README'), '');
    expect(path.basename(uniqueDownloadPath(dir, 'README'))).toBe('README (1)');
    for (let i = 1; i <= 1000; i++) fs.writeFileSync(path.join(dir, `README (${i})`), '');
    expect(path.basename(uniqueDownloadPath(dir, 'README'))).toMatch(/^README-\d+$/);
    fs.writeFileSync(path.join(dir, 'a.'), '');
    expect(path.basename(uniqueDownloadPath(dir, 'a.'))).toBe('a (1).');
  });
});
