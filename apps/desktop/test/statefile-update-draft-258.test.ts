import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StateFile } from '../src/main/state';

interface S { count: number; nested: { x: number }; name: string }
let dir: string; let file: string;
const mk = () => new StateFile<S>(file, { count: 0, nested: { x: 1 }, name: 'd' });
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sf258-')); file = path.join(dir, 'state.json'); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('StateFile update draft 258', () => {
  it('update mutates draft only; returned value is persisted', () => {
    const sf = mk();
    sf.set({ count: 1, nested: { x: 2 }, name: 'a' });
    const next = sf.update((draft) => { draft.count = 2; draft.nested.x = 3; });
    expect(next).toEqual({ count: 2, nested: { x: 3 }, name: 'a' });
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual(next);
    expect(mk().get()).toEqual(next); // restart
  });

  it('draft isolation: throwing callback leaves persisted value untouched', () => {
    const sf = mk();
    sf.set({ count: 5, nested: { x: 5 }, name: 'keep' });
    expect(() => sf.update((draft) => { draft.count = 99; draft.nested.x = 99; throw new Error('boom'); })).toThrow('boom');
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ count: 5, nested: { x: 5 }, name: 'keep' });
    // New instance still reads old value
    expect(mk().get()).toEqual({ count: 5, nested: { x: 5 }, name: 'keep' });
  });

  it('update returning explicit value wins over draft', () => {
    const sf = mk();
    const next = sf.update((draft) => { draft.count = 111; return { count: 7, nested: { x: 7 }, name: 'ret' }; });
    expect(next).toEqual({ count: 7, nested: { x: 7 }, name: 'ret' });
    expect(mk().get()).toEqual(next);
  });

  it('migrate hook transforms raw on load; invalid migrate result keeps defaults', () => {
    fs.writeFileSync(file, JSON.stringify({ count: 42, extra: 'drop' }));
    const sf = new StateFile<S>(file, { count: 0, nested: { x: 1 }, name: 'd' }, (raw: any) => ({ count: raw.count * 2 }));
    expect(sf.get().count).toBe(84);
    expect(sf.get().name).toBe('d'); // defaults merged
    fs.writeFileSync(file, JSON.stringify({ count: 1 }));
    const bad = new StateFile<S>(file, { count: 0, nested: { x: 1 }, name: 'd' }, () => null);
    expect(bad.get()).toEqual({ count: 0, nested: { x: 1 }, name: 'd' });
  });
});
