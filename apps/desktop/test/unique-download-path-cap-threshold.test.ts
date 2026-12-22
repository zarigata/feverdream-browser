import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

vi.mock('electron', () => ({ session: {}, app: { getPath: () => os.tmpdir() } }));
const { uniqueDownloadPath } = await import('../src/main/security');

/** Oracle: base name, then "name (i).ext" for i = 1..1000, else a "name-<stamp>.ext" fallback. */
function expected(dir: string, taken: Set<string>): string | RegExp {
  if (!taken.has('file.zip')) return path.join(dir, 'file.zip');
  for (let i = 1; i <= 1000; i++) if (!taken.has(`file (${i}).zip`)) return path.join(dir, `file (${i}).zip`);
  return new RegExp(`^${dir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/file-\\d{13,}(-1)?\\.zip$`);
}

function fixture(copies: number) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-cap-'));
  const taken = new Set<string>(['file.zip']);
  fs.writeFileSync(path.join(dir, 'file.zip'), '');
  for (let i = 1; i <= copies; i++) { fs.writeFileSync(path.join(dir, `file (${i}).zip`), ''); taken.add(`file (${i}).zip`); }
  return { dir, taken };
}

describe('uniqueDownloadPath at the 1000-copy cap: 999 / 1000 / 1001 existing copies', () => {
  for (const copies of [999, 1000, 1001]) {
    it(`${copies} copies on disk`, () => {
      const { dir, taken } = fixture(copies);
      const got = uniqueDownloadPath(dir, 'file.zip');
      const want = expected(dir, taken);
      if (typeof want === 'string') expect(got).toBe(want);
      else expect(got).toMatch(want);
      expect(fs.existsSync(got)).toBe(false);
      fs.rmSync(dir, { recursive: true, force: true });
    });
  }

  it('same cap, but the copies are in-flight reservations instead of files', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-cap-r-'));
    const reserved = new Set([path.join(dir, 'file.zip'), ...Array.from({ length: 1000 }, (_, i) => path.join(dir, `file (${i + 1}).zip`))]);
    const a = uniqueDownloadPath(dir, 'file.zip', reserved);
    expect(a).toMatch(/file-\d{13,}\.zip$/);
    reserved.add(a);
    const b = uniqueDownloadPath(dir, 'file.zip', reserved);
    expect(b).not.toBe(a);
    expect(reserved.has(b)).toBe(false);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
