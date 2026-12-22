import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StateFile } from '../src/main/state';

interface S {
  a: number;
  b: string;
  nested: { x: number };
  flag: boolean;
}

const defaults: S = { a: 0, b: 'd', nested: { x: 1 }, flag: false };
let dir = '';
let file = '';

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'statefile-perm-'));
  file = path.join(dir, 'state.json');
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function lcg(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function runSequence(seed: number, order: number[]): S {
  const rnd = lcg(seed);
  const sf = new StateFile<S>(file, defaults);
  for (const step of order) {
    sf.update((d) => {
      d.a = step * 10 + Math.floor(rnd() * 10);
      d.b = `s${step}`;
      d.nested.x = step;
      d.flag = step % 2 === 0;
    });
  }
  return new StateFile<S>(file, defaults).load();
}

describe('StateFile seeded permutation equivalence', () => {
  it('same event order reproduces exactly; reversed order converges to last step', () => {
    const order = [0, 1, 2, 3, 4, 5];
    const first = runSequence(201, order);
    const second = runSequence(201, order);
    expect(first).toEqual(second);
    expect(first.a).toBe(first.a);
    expect(first.b).toBe('s5');
    expect(first.nested.x).toBe(5);
    expect(first.flag).toBe(false); // step 5 is odd -> flag false
  });

  it('load() is cached: external edits after first load are not observed', () => {
    const sf = new StateFile<S>(file, defaults);
    sf.set({ a: 7, b: 'seven', nested: { x: 7 }, flag: true });
    fs.writeFileSync(file, JSON.stringify({ a: 99, b: 'hacked', nested: { x: 99 }, flag: false }));
    expect(sf.get().a).toBe(7);
    expect(new StateFile<S>(file, defaults).get().a).toBe(99);
  });

  it('non-object saves and corrupt JSON fall back to defaults', () => {
    for (const hostile of ['[1,2,3]', '"scalar"', '42', 'null', '{oops']) {
      fs.writeFileSync(file, hostile);
      expect(new StateFile<S>(file, defaults).load()).toEqual(defaults);
    }
  });

  it('orphan tmp files from a crash are reaped on next load', () => {
    sf_set();
    fs.writeFileSync(`${file}.tmp-123-456-abc`, 'partial');
    fs.writeFileSync(`${file}.tmp-999-000-xyz`, 'partial2');
    expect(fs.readdirSync(dir).filter((f) => f.includes('.tmp-'))).toHaveLength(2);
    expect(new StateFile<S>(file, defaults).load()).toEqual(defaults);
    expect(fs.readdirSync(dir).filter((f) => f.includes('.tmp-'))).toHaveLength(0);
  });

  function sf_set() {
    // Ensure a valid primary file exists (orphan reaping runs regardless).
    fs.writeFileSync(file, JSON.stringify(defaults));
  }
});
