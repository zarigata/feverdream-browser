import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

vi.mock('../src/main/logger', () => ({ log: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
import { StateFile } from '../src/main/state';

type S = { homepage: string; n: number };

describe('StateFile repeated corruption keeps the user\'s original data recoverable', () => {
  it('corrupt -> run -> corrupt again: the first backup (real user data) is not overwritten', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-rc-'));
    const f = path.join(dir, 'settings.json');
    const original = '{"homepage":"https://my-precious.example","n":42,';
    fs.writeFileSync(f, original);

    const run1 = new StateFile<S>(f, { homepage: 'about:blank', n: 0 });
    expect(run1.load()).toEqual({ homepage: 'about:blank', n: 0 });
    run1.update((s) => { s.n = 1; });

    fs.writeFileSync(f, '');
    const run2 = new StateFile<S>(f, { homepage: 'about:blank', n: 0 });
    expect(run2.load()).toEqual({ homepage: 'about:blank', n: 0 });
    run2.update((s) => { s.n = 2; });

    const backups = fs.readdirSync(dir).filter((e) => e.includes('.corrupt')).map((e) => fs.readFileSync(path.join(dir, e), 'utf8'));
    expect(backups).toContain(original);
    expect(JSON.parse(fs.readFileSync(f, 'utf8'))).toEqual({ homepage: 'about:blank', n: 2 });
    for (let i = 0; i < 4; i++) {
      fs.writeFileSync(f, `garbage-${i}`);
      new StateFile<S>(f, { homepage: 'about:blank', n: 0 }).load();
    }
    const names = fs.readdirSync(dir).filter((e) => e.includes('.corrupt')).sort();
    expect(names).toEqual(['settings.json.corrupt', 'settings.json.corrupt.1', 'settings.json.corrupt.2']);
    expect(fs.readFileSync(`${f}.corrupt`, 'utf8')).toBe(original);
    expect(fs.readFileSync(`${f}.corrupt.2`, 'utf8')).toBe('garbage-3');
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('empty, whitespace, NUL-filled and truncated files all fall back to defaults and keep the bytes', () => {
    for (const bad of ['', '   \n', '\0\0\0\0', '{"a":', '[1,2', 'null']) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-rc2-'));
      const f = path.join(dir, 's.json');
      fs.writeFileSync(f, bad);
      const sf = new StateFile<{ a: number }>(f, { a: 1 });
      expect(sf.load(), JSON.stringify(bad)).toEqual({ a: 1 });
      if (bad !== 'null') expect(fs.readFileSync(`${f}.corrupt`, 'utf8'), JSON.stringify(bad)).toBe(bad);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
