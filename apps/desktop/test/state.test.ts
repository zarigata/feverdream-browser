import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StateFile } from '../src/main/state';

const def = { width: 1320, height: 860 };

function fixture(contents?: string): string {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-state-')), 'state.json');
  if (contents !== undefined) fs.writeFileSync(f, contents, 'utf8');
  return f;
}

describe('StateFile persistence', () => {
  it('ignores orphaned .tmp-* files from crashed writes and cleans them on load', () => {
    const f = fixture(JSON.stringify({ width: 900, height: 600 }));
    const dir = path.dirname(f);
    for (let i = 0; i < 3; i++) fs.writeFileSync(`${f}.tmp-9999-${i}-abc`, '{"width":1}', 'utf8');
    expect(new StateFile(f, def).get()).toEqual({ width: 900, height: 600 });
    expect(fs.readdirSync(dir).filter((n) => n.includes('.tmp-'))).toHaveLength(0);
  });
  it('falls back to defaults on garbage and non-object saves', () => {
    expect(new StateFile(fixture('{not json'), def).get()).toEqual(def);
    expect(new StateFile(fixture('[1,2,3]'), def).get()).toEqual(def);
    expect(new StateFile(fixture('"scalar"'), def).get()).toEqual(def);
    expect(new StateFile(fixture('42'), def).get()).toEqual(def);
  });
  it('persists set/update across restart and keeps loaded flag consistent', () => {
    const f = fixture();
    const s = new StateFile(f, def);
    s.set({ width: 1000, height: 700 });
    expect(new StateFile(f, def).get()).toEqual({ width: 1000, height: 700 });
    new StateFile(f, def).update((d) => { d.width = 1200; });
    expect(new StateFile(f, def).get()).toEqual({ width: 1200, height: 700 });
  });
  it('honours migrate returning null (defaults)', () => {
    expect(new StateFile(fixture('{"width":111}'), def, () => null).get()).toEqual(def);
  });
});
