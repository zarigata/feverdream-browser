import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StateFile } from '../src/main/state';

interface S { n: number; s: string }

describe('StateFile atomicity', () => {
  it('orphan tmp from a crashed write is reaped and live file wins', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-stateatom-'));
    const file = path.join(dir, 'state.json');
    fs.writeFileSync(file, JSON.stringify({ n: 42, s: 'live' }));
    fs.writeFileSync(`${file}.tmp-99999-1234-abc`, JSON.stringify({ n: 999, s: 'orphan' }));
    const sf = new StateFile<S>(file, { n: 0, s: 'default' });
    expect(sf.get()).toEqual({ n: 42, s: 'live' });
    expect(fs.readdirSync(dir)).toEqual(['state.json']);
  });
  it('set() writes via tmp+rename and reload sees the new value', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-stateatom2-'));
    const file = path.join(dir, 'state.json');
    const sf = new StateFile<S>(file, { n: 0, s: 'default' });
    sf.set({ n: 7, s: 'new' });
    expect(fs.readdirSync(dir)).toEqual(['state.json']);
    expect(new StateFile<S>(file, { n: 0, s: 'default' }).get()).toEqual({ n: 7, s: 'new' });
  });
  it('update() with a mutating fn persists the draft', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-stateatom3-'));
    const file = path.join(dir, 'state.json');
    const sf = new StateFile<S>(file, { n: 1, s: 'a' });
    sf.update((d) => { d.n = 2; });
    expect(sf.get()).toEqual({ n: 2, s: 'a' });
  });
});
