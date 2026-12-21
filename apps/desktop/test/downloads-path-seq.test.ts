import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { uniqueDownloadPath } from '../src/main/security';

describe('uniqueDownloadPath collisions', () => {
  it('NUL byte and path separators are sanitized', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dlpath-'));
    const p = uniqueDownloadPath(dir, 'evil\0name/../x.txt');
    expect(p).toBe(path.join(dir, 'evilname_.._x.txt'));
  });
  it('1001 pre-seeded collisions fall back to a unique timestamped path', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dlpath2-'));
    fs.writeFileSync(path.join(dir, 'file.txt'), '');
    for (let i = 1; i <= 1000; i++) fs.writeFileSync(path.join(dir, `file (${i}).txt`), '');
    const p = uniqueDownloadPath(dir, 'file.txt');
    expect(fs.existsSync(p)).toBe(false);
    expect(path.basename(p)).toMatch(/^file-\d+\.txt$/);
  });
  it('empty dir returns the plain name fast (baseline)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dlpath3-'));
    const t0 = performance.now();
    expect(uniqueDownloadPath(dir, 'fresh.txt')).toBe(path.join(dir, 'fresh.txt'));
    expect(performance.now() - t0).toBeLessThan(10);
  });
});
