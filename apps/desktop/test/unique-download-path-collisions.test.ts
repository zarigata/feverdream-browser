import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { uniqueDownloadPath } from '../src/main/security';

const dirs: string[] = [];
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(1_700_000_000_000); });
afterEach(() => {
  vi.useRealTimers();
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

function openDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dlp-'));
  dirs.push(dir);
  return dir;
}
function touch(dir: string, name: string) { fs.writeFileSync(path.join(dir, name), 'x'); }

describe('uniqueDownloadPath collision boundary', () => {
  it('returns the bare name when free', () => {
    const dir = openDir();
    expect(uniqueDownloadPath(dir, 'report.pdf')).toBe(path.join(dir, 'report.pdf'));
  });

  it(' (1) .. (999) then (1000) when those names exist', () => {
    const dir = openDir();
    touch(dir, 'a.txt');
    touch(dir, 'a (1).txt');
    expect(uniqueDownloadPath(dir, 'a.txt')).toBe(path.join(dir, 'a (2).txt'));
  });

  it('when base + (1)..(1000) all exist, falls back to a timestamped name', () => {
    const dir = openDir();
    touch(dir, 'f.bin');
    for (let i = 1; i <= 1000; i++) touch(dir, `f (${i}).bin`);
    const got = uniqueDownloadPath(dir, 'f.bin');
    expect(got).toBe(path.join(dir, 'f-1700000000000.bin'));
    expect(fs.existsSync(got)).toBe(false);
  });

  it('same-millisecond repeated fallback calls are monotonic, never colliding', () => {
    const dir = openDir();
    touch(dir, 'g.bin');
    for (let i = 1; i <= 1000; i++) touch(dir, `g (${i}).bin`);
    touch(dir, 'g-1700000000000.bin');
    const first = uniqueDownloadPath(dir, 'g.bin');
    expect(first).toBe(path.join(dir, 'g-1700000000001.bin'));
    const second = uniqueDownloadPath(dir, 'g.bin');
    expect(second).toBe(path.join(dir, 'g-1700000000002.bin'));
    expect(first).not.toBe(second);
  });

  it('sanitizes separators, NULs, leading dots, and blank names', () => {
    const dir = openDir();
    // Slashes become '_' first, then leading dots are stripped: ../evil.zip
    // -> .._evil.zip -> _evil.zip (never escapes dir).
    expect(uniqueDownloadPath(dir, '../evil.zip')).toBe(path.join(dir, '_evil.zip'));
    expect(uniqueDownloadPath(dir, 'a/b\\c.zip')).toBe(path.join(dir, 'a_b_c.zip'));
    expect(uniqueDownloadPath(dir, '...hidden')).toBe(path.join(dir, 'hidden'));
    expect(uniqueDownloadPath(dir, '   ')).toBe(path.join(dir, 'download'));
  });
});
