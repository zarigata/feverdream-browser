import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StateFile } from '../src/main/state';

interface S { theme: string; count: number; nested: { a: number } }
const defaults: S = { theme: 'midnight', count: 0, nested: { a: 1 } };
let dir: string; let file: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-state-')); file = path.join(dir, 'state.json'); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('StateFile crash recovery', () => {
  it('set persists atomically; no tmp leftovers; restart reads disk', () => {
    new StateFile<S>(file, defaults).set({ theme: 'nord', count: 5, nested: { a: 2 } });
    expect(fs.readdirSync(dir).filter((e) => e.includes('.tmp-'))).toEqual([]);
    expect(new StateFile<S>(file, defaults).get()).toEqual({ theme: 'nord', count: 5, nested: { a: 2 } });
  });

  it('orphan .tmp-* from crash reaped on load, valid main file kept', () => {
    fs.writeFileSync(file, JSON.stringify({ theme: 'good', count: 3, nested: { a: 9 } }));
    fs.writeFileSync(`${file}.tmp-123-999-abc`, 'partial garbage');
    fs.writeFileSync(`${file}.tmp-999-999-zzz`, '{"theme":"evil"}');
    fs.writeFileSync(`${file}.bak`, 'keep me');
    const v = new StateFile<S>(file, defaults).get();
    expect(v).toEqual({ theme: 'good', count: 3, nested: { a: 9 } });
    expect(fs.readdirSync(dir).sort()).toEqual(['state.json', 'state.json.bak']);
  });

  it('orphan tmp with no main file: defaults, tmp reaped', () => {
    fs.writeFileSync(`${file}.tmp-1-2-3`, '{"theme":"ghost"}');
    expect(new StateFile<S>(file, defaults).get()).toEqual(defaults);
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it('hostile saves: array/scalar/null/corrupt JSON → defaults, never spread', () => {
    for (const bad of ['[1,2]', '"text"', '42', 'null', '{"theme":']) {
      fs.writeFileSync(file, bad);
      const v = new StateFile<S>(file, defaults).get();
      expect(v.theme, bad).toBe('midnight');
      expect(v.count, bad).toBe(0);
    }
    // Valid JSON object merges over defaults (field validation is the caller's job).
    fs.writeFileSync(file, '{"theme":"ok"}');
    expect(new StateFile<S>(file, defaults).get()).toEqual({ theme: 'ok', count: 0, nested: { a: 1 } });
  });

  it('migrate hook: returning null keeps defaults; partial merged over defaults', () => {
    fs.writeFileSync(file, JSON.stringify({ theme: 'legacy', extra: true }));
    const migrated = new StateFile<S>(file, defaults, (raw) => (raw as any).theme === 'legacy' ? { theme: 'midnight-studio' } : null);
    expect(migrated.get()).toEqual({ theme: 'midnight-studio', count: 0, nested: { a: 1 } });
    fs.rmSync(file);
    fs.writeFileSync(file, JSON.stringify({ theme: 'other' }));
    const rejected = new StateFile<S>(file, defaults, () => null);
    expect(rejected.get()).toEqual(defaults);
  });

  it('update: draft mutation isolated; return value wins; bad draft throws without persisting', () => {
    const sf = new StateFile<S>(file, defaults);
    sf.update((d) => { d.nested.a = 42; d.count = 7; });
    expect(sf.get()).toEqual({ theme: 'midnight', count: 7, nested: { a: 42 } });
    sf.update(() => ({ theme: 'ret', count: 1, nested: { a: 3 } }));
    expect(sf.get().theme).toBe('ret');
    expect(() => sf.update(() => { throw new Error('boom'); })).toThrow('boom');
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).theme).toBe('ret');
  });

  it('get() caches: external edits after first load not seen (documented)', () => {
    const sf = new StateFile<S>(file, defaults);
    expect(sf.get()).toEqual(defaults);
    fs.writeFileSync(file, JSON.stringify({ theme: 'external', count: 9, nested: { a: 9 } }));
    expect(sf.get()).toEqual(defaults);
    sf.set({ theme: 'fresh', count: 1, nested: { a: 1 } });
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).theme).toBe('fresh');
  });
});
