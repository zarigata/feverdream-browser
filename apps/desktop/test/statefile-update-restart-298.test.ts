import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StateFile } from '../src/main/state';

interface State { count: number; tag: string }
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

function fixture(name: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `fd-state298-${name}-`)); dirs.push(dir);
  return path.join(dir, 'state.json');
}

describe('StateFile update/restart 298', () => {
  it('update() mutates draft and persists across restart', () => {
    const file = fixture('a');
    const s1 = new StateFile<State>(file, { count: 0, tag: 'init' });
    expect(s1.update(d => { d.count += 1; })).toEqual({ count: 1, tag: 'init' });
    s1.update(d => { d.count += 2; d.tag = 'v2'; });
    const s2 = new StateFile<State>(file, { count: 0, tag: 'init' });
    expect(s2.get()).toEqual({ count: 3, tag: 'v2' });
  });

  it('update() return value overrides draft', () => {
    const file = fixture('b');
    const s = new StateFile<State>(file, { count: 0, tag: 'init' });
    expect(s.update(() => ({ count: 99, tag: 'override' }))).toEqual({ count: 99, tag: 'override' });
    expect(new StateFile<State>(file, { count: 0, tag: 'init' }).get().count).toBe(99);
  });

  it('corrupt JSON on load -> defaults, then set overwrites cleanly', () => {
    const file = fixture('c');
    fs.writeFileSync(file, 'not json{{{');
    const s = new StateFile<State>(file, { count: 7, tag: 'def' });
    expect(s.get()).toEqual({ count: 7, tag: 'def' });
    s.set({ count: 8, tag: 'after' });
    expect(new StateFile<State>(file, { count: 7, tag: 'def' }).get()).toEqual({ count: 8, tag: 'after' });
  });

  it('migrate returning null keeps defaults; migrate can reshape', () => {
    const file = fixture('d');
    fs.writeFileSync(file, JSON.stringify({ count: 5, tag: 'disk' }));
    const s = new StateFile<State>(file, { count: 0, tag: 'init' }, (raw) => {
      const r = raw as Record<string, unknown>;
      return typeof r.count === 'number' && r.count > 10 ? { count: 10, tag: 'clamped' } : null;
    });
    expect(s.get()).toEqual({ count: 0, tag: 'init' }); // 5 <= 10 -> null -> defaults
    const s2 = new StateFile<State>(file, { count: 0, tag: 'init' }, (raw) => {
      const r = raw as Record<string, unknown>;
      return typeof r.count === 'number' && r.count > 3 ? { count: 10, tag: 'clamped' } : null;
    });
    expect(s2.get()).toEqual({ count: 10, tag: 'clamped' });
  });

  it('no leftover tmp files after set', () => {
    const file = fixture('e');
    const s = new StateFile<State>(file, { count: 0, tag: 'init' });
    s.set({ count: 1, tag: 'x' });
    const leftovers = fs.readdirSync(path.dirname(file)).filter(n => n.startsWith('state.json.tmp-'));
    expect(leftovers).toEqual([]);
  });
});
