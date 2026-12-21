import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { uniqueDownloadPath } from '../src/main/security';

function dirWith(names: string[]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dlp-'));
  for (const n of names) fs.writeFileSync(path.join(dir, n), 'existing');
  return dir;
}

describe('uniqueDownloadPath', () => {
  it('free name returned as-is', () => {
    const dir = dirWith([]);
    expect(uniqueDownloadPath(dir, 'f.zip')).toBe(path.join(dir, 'f.zip'));
  });
  it('first collision gets (1), then (2), (3) monotonically', () => {
    const dir = dirWith(['f.zip']);
    expect(path.basename(uniqueDownloadPath(dir, 'f.zip'))).toBe('f (1).zip');
    fs.writeFileSync(path.join(dir, 'f (1).zip'), 'x');
    expect(path.basename(uniqueDownloadPath(dir, 'f.zip'))).toBe('f (2).zip');
    fs.writeFileSync(path.join(dir, 'f (2).zip'), 'x');
    expect(path.basename(uniqueDownloadPath(dir, 'f.zip'))).toBe('f (3).zip');
  });
  it('extensionless names get suffix without dot', () => {
    const dir = dirWith(['README']);
    expect(path.basename(uniqueDownloadPath(dir, 'README'))).toBe('README (1)');
  });
  it('path separators and leading dots are neutralized', () => {
    const dir = dirWith([]);
    expect(path.basename(uniqueDownloadPath(dir, '../evil.zip'))).toBe('_evil.zip');
    expect(path.basename(uniqueDownloadPath(dir, '...hidden.zip'))).toBe('hidden.zip');
  });
  it('existing files are never overwritten (content intact)', () => {
    const dir = dirWith(['f.zip']);
    const next = uniqueDownloadPath(dir, 'f.zip');
    fs.writeFileSync(next, 'new');
    expect(fs.readFileSync(path.join(dir, 'f.zip'), 'utf8')).toBe('existing');
  });
});
