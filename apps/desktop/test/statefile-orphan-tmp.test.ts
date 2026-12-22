import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StateFile } from '../src/main/state';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

function openDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sf-'));
  dirs.push(dir);
  return dir;
}

interface Prefs { theme: string; count: number }

describe('StateFile orphan tmp reaping and load memoization', () => {
  it('load() reaps orphan .tmp- files from an interrupted write', () => {
    const dir = openDir();
    const file = path.join(dir, 'prefs.json');
    fs.writeFileSync(path.join(dir, 'prefs.json.tmp-123-1700000000000-abc'), '{"theme":"stale"}');
    fs.writeFileSync(path.join(dir, 'prefs.json.tmp-999-1-xyz'), 'partial');
    fs.writeFileSync(path.join(dir, 'other.json.tmp-1-2-z'), 'keep me');
    const sf = new StateFile<Prefs>(file, { theme: 'default', count: 0 });
    expect(sf.get().theme).toBe('default');
    expect(fs.existsSync(path.join(dir, 'prefs.json.tmp-123-1700000000000-abc'))).toBe(false);
    expect(fs.existsSync(path.join(dir, 'prefs.json.tmp-999-1-xyz'))).toBe(false);
    // Unrelated tmp files are left alone.
    expect(fs.existsSync(path.join(dir, 'other.json.tmp-1-2-z'))).toBe(true);
  });

  it('set() writes atomically and leaves no tmp behind', () => {
    const dir = openDir();
    const file = path.join(dir, 'prefs.json');
    const sf = new StateFile<Prefs>(file, { theme: 'default', count: 0 });
    sf.set({ theme: 'dark', count: 3 });
    expect(fs.readdirSync(dir).filter((f) => f.includes('.tmp-'))).toEqual([]);
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ theme: 'dark', count: 3 });
    expect(new StateFile<Prefs>(file, { theme: 'default', count: 0 }).get()).toEqual({ theme: 'dark', count: 3 });
  });

  it('load() is memoized: external disk edits after first load are ignored', () => {
    const dir = openDir();
    const file = path.join(dir, 'prefs.json');
    fs.writeFileSync(file, JSON.stringify({ theme: 'first', count: 1 }));
    const sf = new StateFile<Prefs>(file, { theme: 'default', count: 0 });
    expect(sf.get().theme).toBe('first');
    fs.writeFileSync(file, JSON.stringify({ theme: 'second', count: 2 }));
    expect(sf.get().theme).toBe('first');
    expect(sf.get().count).toBe(1);
  });

  it('non-object saves and garbage JSON keep defaults; migrate can reject (null)', () => {
    const dir = openDir();
    const file = path.join(dir, 'prefs.json');
    fs.writeFileSync(file, '[1, 2, 3]');
    expect(new StateFile<Prefs>(file, { theme: 'default', count: 0 }).get()).toEqual({ theme: 'default', count: 0 });
    fs.writeFileSync(file, '{ broken');
    expect(new StateFile<Prefs>(file, { theme: 'default', count: 0 }).get()).toEqual({ theme: 'default', count: 0 });
    fs.writeFileSync(file, JSON.stringify({ theme: 'migrated', count: 9, extra: true }));
    const sf = new StateFile<Prefs>(file, { theme: 'default', count: 0 }, (raw) => {
      const r = raw as Record<string, unknown>;
      return typeof r.theme === 'string' ? { theme: r.theme } : null;
    });
    expect(sf.get()).toEqual({ theme: 'migrated', count: 0 });
  });

  it('update() mutates via draft and persists', () => {
    const dir = openDir();
    const file = path.join(dir, 'prefs.json');
    const sf = new StateFile<Prefs>(file, { theme: 'default', count: 0 });
    expect(sf.update((d) => { d.count += 1; d.theme = 'mutated'; }).count).toBe(1);
    expect(new StateFile<Prefs>(file, { theme: 'default', count: 0 }).get()).toEqual({ theme: 'mutated', count: 1 });
  });
});
