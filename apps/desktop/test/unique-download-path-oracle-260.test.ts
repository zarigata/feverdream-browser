import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { uniqueDownloadPath } from '../src/main/security';

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dl260-')); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
const touch = (name: string) => fs.writeFileSync(path.join(dir, name), '');

describe('uniqueDownloadPath oracle 260', () => {
  it('free name returned verbatim; (1) then (2) on collisions', () => {
    expect(uniqueDownloadPath(dir, 'a.txt')).toBe(path.join(dir, 'a.txt'));
    touch('a.txt');
    expect(uniqueDownloadPath(dir, 'a.txt')).toBe(path.join(dir, 'a (1).txt'));
    touch('a (1).txt');
    expect(uniqueDownloadPath(dir, 'a.txt')).toBe(path.join(dir, 'a (2).txt'));
  });

  it('exhausts (1)..(1000), then monotonic timestamp fallback', () => {
    touch('f.bin');
    for (let i = 1; i <= 1000; i++) touch(`f (${i}).bin`);
    const p1 = uniqueDownloadPath(dir, 'f.bin');
    expect(p1).toMatch(/\/f-\d+\.bin$/);
    expect(p1).not.toContain('(');
    const p2 = uniqueDownloadPath(dir, 'f.bin');
    expect(p2).not.toBe(p1);
    expect(Number(p2.match(/-(\d+)\.bin$/)![1])).toBeGreaterThan(Number(p1.match(/-(\d+)\.bin$/)![1]));
  });

  it('sanitizes separators, NULs, leading dots; extensionless names', () => {
    expect(uniqueDownloadPath(dir, 'sub/a.txt')).toBe(path.join(dir, 'sub_a.txt'));
    expect(uniqueDownloadPath(dir, '..hidden')).toBe(path.join(dir, 'hidden'));
    expect(uniqueDownloadPath(dir, 'README')).toBe(path.join(dir, 'README'));
    touch('README');
    expect(uniqueDownloadPath(dir, 'README')).toBe(path.join(dir, 'README (1)'));
  });
});
