import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StateFile } from '../src/main/state';

const dirs: string[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_700_000_000_000);
});

afterEach(() => {
  vi.useRealTimers();
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

interface DemoState { a: number; b: string; c: boolean }
const DEFAULTS: DemoState = { a: 1, b: 'x', c: false };

function openFile(name = 'state.json', migrate?: (raw: unknown) => Partial<DemoState> | null) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sf-'));
  dirs.push(dir);
  const p = path.join(dir, name);
  return { dir, p, file: new StateFile<DemoState>(p, { ...DEFAULTS }, migrate) };
}

describe('StateFile lifecycle', () => {
  it('missing file returns defaults and writes nothing until set', () => {
    const { p, file } = openFile();
    expect(file.get()).toEqual(DEFAULTS);
    expect(fs.existsSync(p)).toBe(false);
    file.set({ a: 2, b: 'y', c: true });
    expect(JSON.parse(fs.readFileSync(p, 'utf8'))).toEqual({ a: 2, b: 'y', c: true });
  });

  it('orphan tmp files from a crashed write are reaped on load', () => {
    const { dir, p, file } = openFile();
    fs.writeFileSync(p, JSON.stringify({ a: 9, b: 'z', c: true }), 'utf8');
    fs.writeFileSync(path.join(dir, 'state.json.tmp-123-1700000000000-abc'), 'partial', 'utf8');
    fs.writeFileSync(path.join(dir, 'unrelated.tmp-123'), 'keep me', 'utf8');
    expect(file.get()).toEqual({ a: 9, b: 'z', c: true });
    expect(fs.readdirSync(dir).some((e) => e.startsWith('state.json.tmp-'))).toBe(false);
    expect(fs.existsSync(path.join(dir, 'unrelated.tmp-123'))).toBe(true);
  });

  it('corrupt file falls back to defaults; set overwrites wholesale', () => {
    const { p, file } = openFile();
    fs.writeFileSync(p, '{garbage', 'utf8');
    expect(file.get()).toEqual(DEFAULTS);
    file.set({ a: 5, b: 'recovered', c: true });
    expect(new StateFile<DemoState>(p, { ...DEFAULTS }).get()).toEqual({ a: 5, b: 'recovered', c: true });
  });

  it('loaded cache ignores external edits until a new instance loads', () => {
    const { p, file } = openFile();
    file.set({ a: 1, b: 'first', c: false });
    fs.writeFileSync(p, JSON.stringify({ a: 99, b: 'external', c: true }), 'utf8');
    expect(file.get()).toEqual({ a: 1, b: 'first', c: false }); // cached
    expect(new StateFile<DemoState>(p, { ...DEFAULTS }).get()).toEqual({ a: 99, b: 'external', c: true });
  });

  it('update mutates a clone and persists; returning a value replaces wholesale', () => {
    const { p, file } = openFile();
    file.update((draft) => { draft.a = 42; });
    expect(file.get()).toEqual({ a: 42, b: 'x', c: false });
    file.update(() => ({ a: -1, b: 'replaced', c: true }));
    expect(file.get()).toEqual({ a: -1, b: 'replaced', c: true });
    expect(JSON.parse(fs.readFileSync(p, 'utf8'))).toEqual({ a: -1, b: 'replaced', c: true });
  });

  it('migrate returning null keeps defaults; array/scalar saves are rejected', () => {
    const { p } = openFile();
    fs.writeFileSync(p, JSON.stringify({ a: 7, b: 'migrated' }), 'utf8');
    const nullMigrate = new StateFile<DemoState>(p, { ...DEFAULTS }, () => null);
    expect(nullMigrate.get()).toEqual(DEFAULTS);
    const picky = new StateFile<DemoState>(p, { ...DEFAULTS }, (raw) => {
      const r = raw as Partial<DemoState>;
      return typeof r.a === 'number' ? { a: r.a } : null;
    });
    expect(picky.get()).toEqual({ ...DEFAULTS, a: 7 }); // only migrated keys applied
    fs.writeFileSync(p, '[1,2]', 'utf8');
    expect(new StateFile<DemoState>(p, { ...DEFAULTS }).get()).toEqual(DEFAULTS);
    fs.writeFileSync(p, '42', 'utf8');
    expect(new StateFile<DemoState>(p, { ...DEFAULTS }).get()).toEqual(DEFAULTS);
  });
});
