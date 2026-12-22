import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

vi.mock('../src/main/logger', () => ({ log: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));
import { StateFile } from '../src/main/state';

let dir = '';
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-state-bom-')); });

describe('StateFile hand-edited and corrupt saves', () => {
  it('reads a file saved with a UTF-8 BOM instead of resetting to defaults', () => {
    const f = path.join(dir, 's.json');
    fs.writeFileSync(f, '\uFEFF{"a":5}');
    expect(new StateFile(f, { a: 1, b: 2 }).load()).toEqual({ a: 5, b: 2 });
    expect(fs.existsSync(`${f}.corrupt`)).toBe(false);
  });

  it('keeps the unreadable original as .corrupt before the next write replaces it', () => {
    const f = path.join(dir, 's.json');
    const broken = '{"a":7, "important":';
    fs.writeFileSync(f, broken);
    const sf = new StateFile<{ a: number }>(f, { a: 1 });
    expect(sf.load()).toEqual({ a: 1 });
    sf.update((x) => { x.a = 3; });
    expect(JSON.parse(fs.readFileSync(f, 'utf8'))).toEqual({ a: 3 });
    expect(fs.readFileSync(`${f}.corrupt`, 'utf8')).toBe(broken);
    expect(new StateFile(f, { a: 1 }).load()).toEqual({ a: 3 });
  });

  it('a failed write leaves no tmp file behind', () => {
    const f = path.join(dir, 'g.json');
    fs.mkdirSync(f);
    const sf = new StateFile(f, { a: 1 });
    expect(sf.load()).toEqual({ a: 1 });
    sf.set({ a: 2 });
    expect(fs.readdirSync(dir).sort()).toEqual(['g.json']);
    expect(sf.get()).toEqual({ a: 2 });
  });
});
