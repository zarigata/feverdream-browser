import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { uniqueDownloadPath } from '../src/main/security';

const mk = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dl-frame-'));
const touch = (dir: string, name: string) => fs.writeFileSync(path.join(dir, name), '');

describe('uniqueDownloadPath -1/0/+1 frame boundaries', () => {
  it('no collision returns plain name; 1 and 2 collisions index from 1', () => {
    const dir = mk();
    expect(path.basename(uniqueDownloadPath(dir, 'a.txt'))).toBe('a.txt');
    touch(dir, 'a.txt');
    expect(path.basename(uniqueDownloadPath(dir, 'a.txt'))).toBe('a (1).txt');
    touch(dir, 'a (1).txt');
    expect(path.basename(uniqueDownloadPath(dir, 'a.txt'))).toBe('a (2).txt');
  });

  it('1000 collision frame exhausts (1).txt..(1000).txt then falls back to timestamp', () => {
    const dir = mk();
    touch(dir, 'f.txt');
    for (let i = 1; i <= 999; i++) touch(dir, `f (${i}).txt`);
    // 999 numbered files present -> next free index is 1000 (the +1 edge).
    expect(path.basename(uniqueDownloadPath(dir, 'f.txt'))).toBe('f (1000).txt');
    touch(dir, 'f (1000).txt');
    // All 1000 numbered slots occupied -> monotonic timestamp fallback.
    const fb1 = path.basename(uniqueDownloadPath(dir, 'f.txt'));
    expect(fb1).toMatch(/^f-\d+\.txt$/);
    const fb2 = path.basename(uniqueDownloadPath(dir, 'f.txt'));
    expect(fb2).toMatch(/^f-\d+\.txt$/);
    // Both fallbacks were returned for the same dir without touching disk, so
    // lastFallbackStamp must make them distinct and monotonic.
    expect(fb1).not.toBe(fb2);
    expect(Number(fb2.match(/\d+/)[0])).toBeGreaterThan(Number(fb1.match(/\d+/)[0]));
  });

  it('hostile names sanitize: traversal, NUL, dotfiles, empty -> safe', () => {
    const dir = mk();
    expect(path.dirname(uniqueDownloadPath(dir, '../evil.txt'))).toBe(dir);
    expect(path.basename(uniqueDownloadPath(dir, 'a\0b.txt'))).toBe('ab.txt');
    expect(path.basename(uniqueDownloadPath(dir, '...hidden'))).toBe('hidden');
    expect(path.basename(uniqueDownloadPath(dir, '..'))).toBe('download');
    expect(path.basename(uniqueDownloadPath(dir, ''))).toBe('download');
    expect(path.basename(uniqueDownloadPath(dir, 'a/b\\c.txt'))).toBe('a_b_c.txt');
  });

  it('extensionless collision keeps no ext in the numbered form', () => {
    const dir = mk();
    touch(dir, 'README');
    expect(path.basename(uniqueDownloadPath(dir, 'README'))).toBe('README (1)');
  });
});
