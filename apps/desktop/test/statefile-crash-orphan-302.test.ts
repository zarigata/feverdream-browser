import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StateFile } from '../src/main/state';

interface State { count: number; tag: string }
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

function fixture(name: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `fd-state302-${name}-`)); dirs.push(dir);
  return path.join(dir, 'state.json');
}

describe('StateFile crash orphan / hostile saves 302', () => {
  it('orphan tmp reaped on load; real file wins', () => {
    const file = fixture('a');
    fs.writeFileSync(file, JSON.stringify({ count: 4, tag: 'disk' }));
    fs.writeFileSync(`${file}.tmp-99999-123-abc`, JSON.stringify({ count: 999, tag: 'stale' }));
    const s = new StateFile<State>(file, { count: 0, tag: 'init' });
    expect(s.get()).toEqual({ count: 4, tag: 'disk' });
    expect(fs.readdirSync(path.dirname(file)).filter(n => n.startsWith('state.json.tmp-'))).toEqual([]);
  });

  it('orphan tmp alone -> defaults, tmp reaped', () => {
    const file = fixture('b');
    fs.writeFileSync(`${file}.tmp-1-1-x`, JSON.stringify({ count: 42, tag: 'ghost' }));
    const s = new StateFile<State>(file, { count: 2, tag: 'def' });
    expect(s.get()).toEqual({ count: 2, tag: 'def' });
    expect(fs.existsSync(`${file}.tmp-1-1-x`)).toBe(false);
  });

  it('non-object saves (array, number, string, null) -> defaults', () => {
    for (const [name, content] of [['arr', '[1,2]'], ['num', '42'], ['str', '"hi"'], ['nul', 'null']] as const) {
      const file = fixture(name);
      fs.writeFileSync(file, content);
      expect(new StateFile<State>(file, { count: 3, tag: 'def' }).get()).toEqual({ count: 3, tag: 'def' }, name);
    }
  });

  it('get() returns same cached object (loaded flag), set replaces it', () => {
    const file = fixture('c');
    const s = new StateFile<State>(file, { count: 0, tag: 'init' });
    expect(s.get()).toBe(s.get());
    s.set({ count: 1, tag: 'next' });
    expect(s.get()).toEqual({ count: 1, tag: 'next' });
    expect(new StateFile<State>(file, { count: 0, tag: 'init' }).get()).toEqual({ count: 1, tag: 'next' });
  });

  it('update() draft isolation: mutating draft without return persists; load caches', () => {
    const file = fixture('d');
    const s = new StateFile<State>(file, { count: 0, tag: 'init' });
    s.update(d => { d.count = 5; });
    const before = s.get();
    expect(s.get()).toBe(before);
    expect(new StateFile<State>(file, { count: 0, tag: 'init' }).get().count).toBe(5);
  });
});
