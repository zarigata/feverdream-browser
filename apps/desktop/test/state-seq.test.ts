import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StateFile } from '../src/main/state';

function tmpFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-state-'));
  return path.join(dir, 's.json');
}

describe('StateFile load resilience', () => {
  it('corrupt JSON → defaults, original bytes kept in .corrupt, main file healed', () => {
    const p = tmpFile();
    fs.writeFileSync(p, '{not json');
    const sf = new StateFile(p, { a: 1, b: 'x' });
    expect(sf.load()).toEqual({ a: 1, b: 'x' });
    expect(fs.readFileSync(`${p}.corrupt`, 'utf8')).toBe('{not json');
    expect(JSON.parse(fs.readFileSync(p, 'utf8'))).toEqual({ a: 1, b: 'x' });
    // Next launch reads the healed file: no second quarantine slot.
    expect(new StateFile(p, { a: 1, b: 'x' }).load()).toEqual({ a: 1, b: 'x' });
    expect(fs.existsSync(`${p}.corrupt.1`)).toBe(false);
  });
  it('array/scalar JSON → defaults', () => {
    const p1 = tmpFile(); fs.writeFileSync(p1, '[1,2,3]');
    expect(new StateFile(p1, { a: 1 }).load()).toEqual({ a: 1 });
    const p2 = tmpFile(); fs.writeFileSync(p2, '"hello"');
    expect(new StateFile(p2, { a: 1 }).load()).toEqual({ a: 1 });
  });
  it('migrate returning null keeps defaults', () => {
    const p = tmpFile(); fs.writeFileSync(p, '{"a": 99}');
    const sf = new StateFile(p, { a: 1 }, () => null);
    expect(sf.load()).toEqual({ a: 1 });
  });
  it('migrate throwing → defaults, no crash', () => {
    const p = tmpFile(); fs.writeFileSync(p, '{"a": 99}');
    const sf = new StateFile(p, { a: 1 }, () => { throw new Error('bad migrate'); });
    expect(sf.load()).toEqual({ a: 1 });
  });
  it('set then load: cached value wins over on-disk edits', () => {
    const p = tmpFile();
    const sf = new StateFile(p, { a: 1 });
    sf.set({ a: 5 });
    fs.writeFileSync(p, '{"a": 777}');
    expect(sf.load()).toEqual({ a: 5 });
  });
});
