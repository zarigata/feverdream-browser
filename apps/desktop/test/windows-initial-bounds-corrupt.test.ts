import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const work = { x: 0, y: 25, width: 1440, height: 875 };
vi.mock('electron', () => ({
  BaseWindow: class {}, WebContentsView: class {}, session: {}, app: { getPath: () => '/tmp' },
  screen: { getAllDisplays: () => [{ workArea: work }], getPrimaryDisplay: () => ({ workArea: work }) },
}));
const { WindowManager } = await import('../src/main/windows');
const { StateFile } = await import('../src/main/state');

let dir: string;
beforeEach(() => void (dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-winstate-'))));
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function boundsFor(body: string) {
  const file = path.join(dir, 'window-state.json');
  fs.writeFileSync(file, body);
  const wm = Object.create(WindowManager.prototype);
  wm.windowStateFile = new StateFile(file, { width: 1320, height: 860 });
  return (wm as unknown as { initialBounds(): { x?: number; y?: number; width: number; height: number } }).initialBounds();
}

const sane = (b: { x?: number; y?: number; width: number; height: number }, ctx: string) => {
  for (const v of [b.x ?? 0, b.y ?? 0, b.width, b.height]) expect(Number.isFinite(v), ctx).toBe(true);
  expect(b.width, ctx).toBeGreaterThanOrEqual(760);
  expect(b.height, ctx).toBeGreaterThanOrEqual(480);
  expect(b.width, ctx).toBeLessThanOrEqual(work.width);
  expect(b.height, ctx).toBeLessThanOrEqual(work.height);
};

describe('initial window bounds from a corrupt window-state.json', () => {
  const bodies = [
    '', '{', 'null', '[]', '"x"',
    '{"width":"big","height":"tall"}',
    '{"x":100,"y":100,"width":"big","height":900}',
    '{"x":100,"y":100,"width":50000,"height":50000}',
    '{"x":100,"y":100,"width":-5,"height":0}',
    '{"x":"100","y":100,"width":1200,"height":800}',
    '{"x":1e308,"y":-1e308,"width":1200,"height":800}',
    '{"width":null,"height":true}',
  ];
  for (const body of bodies) it(`boots with sane bounds: ${body || '(empty)'}`, () => sane(boundsFor(body), body));

  it('a valid on-screen state is restored as saved', () => {
    expect(boundsFor('{"x":100,"y":100,"width":1200,"height":800}')).toEqual({ x: 100, y: 100, width: 1200, height: 800 });
  });
});
