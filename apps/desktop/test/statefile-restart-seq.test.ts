import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StateFile } from '../src/main/state';

const dirs: string[] = [];

function freshFile<T extends object>(name: string, defaults: T, migrate?: (raw: unknown) => Partial<T> | null) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-state-'));
  dirs.push(dir);
  const filePath = path.join(dir, name);
  return { dir, filePath, make: () => new StateFile(filePath, defaults, migrate) };
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

interface Prefs { theme: string; volume: number; extra?: string }

describe('StateFile persistence and restart', () => {
  it('missing file loads defaults; set() persists across restart', () => {
    const { make } = freshFile<Prefs>('prefs.json', { theme: 'dark', volume: 0.5 });
    const first = make();
    expect(first.get()).toEqual({ theme: 'dark', volume: 0.5 });
    first.set({ theme: 'light', volume: 0.9 });
    const restarted = make();
    expect(restarted.get()).toEqual({ theme: 'light', volume: 0.9 });
  });

  it('update() supports draft mutation and returned replacement', () => {
    const { make } = freshFile<Prefs>('prefs.json', { theme: 'dark', volume: 0.5 });
    const sf = make();
    sf.update((draft) => { draft.volume = 0.7; });
    expect(sf.get().volume).toBe(0.7);
    sf.update(() => ({ theme: 'solarized', volume: 0.1 }));
    expect(sf.get()).toEqual({ theme: 'solarized', volume: 0.1 });
    const restarted = make();
    expect(restarted.get()).toEqual({ theme: 'solarized', volume: 0.1 });
  });

  it('load() reaps orphan .tmp-* files and loads the real file', () => {
    const { dir, filePath, make } = freshFile<Prefs>('prefs.json', { theme: 'dark', volume: 0.5 });
    const first = make();
    first.set({ theme: 'light', volume: 0.9 });
    const orphan = path.join(dir, 'prefs.json.tmp-9999-1700000000000-abc');
    fs.writeFileSync(orphan, '{"theme":"orphan"}', 'utf8');
    const restarted = make();
    expect(restarted.get()).toEqual({ theme: 'light', volume: 0.9 });
    expect(fs.existsSync(orphan)).toBe(false);
    expect(fs.existsSync(filePath)).toBe(true);
  });

  it('orphan tmp without a real file loads defaults and still reaps', () => {
    const { dir, make } = freshFile<Prefs>('prefs.json', { theme: 'dark', volume: 0.5 });
    const orphan = path.join(dir, 'prefs.json.tmp-9999-1700000000000-abc');
    fs.writeFileSync(orphan, '{"theme":"orphan"}', 'utf8');
    const sf = make();
    expect(sf.get()).toEqual({ theme: 'dark', volume: 0.5 });
    expect(fs.existsSync(orphan)).toBe(false);
  });

  it('corrupt JSON falls back to defaults', () => {
    const { filePath, make } = freshFile<Prefs>('prefs.json', { theme: 'dark', volume: 0.5 });
    fs.writeFileSync(filePath, '{not json', 'utf8');
    expect(make().get()).toEqual({ theme: 'dark', volume: 0.5 });
  });

  it('array and scalar JSON are not spread into state', () => {
    for (const bad of ['[1,2,3]', '"hello"', '42', 'null']) {
      const { filePath, make } = freshFile<Prefs>('prefs.json', { theme: 'dark', volume: 0.5 });
      fs.writeFileSync(filePath, bad, 'utf8');
      expect(make().get(), bad).toEqual({ theme: 'dark', volume: 0.5 });
    }
  });

  it('partial saves merge over defaults; migrate can transform raw', () => {
    const { dir, make } = freshFile<Prefs>('prefs.json', { theme: 'dark', volume: 0.5 });
    const filePath = path.join(dir, 'prefs.json');
    fs.writeFileSync(filePath, JSON.stringify({ volume: 0.2 }), 'utf8');
    expect(make().get()).toEqual({ theme: 'dark', volume: 0.2 });
    fs.writeFileSync(filePath, JSON.stringify({ theme: 'legacy', volume: 0.3 }), 'utf8');
    const migrated = new StateFile<Prefs>(filePath, { theme: 'dark', volume: 0.5 }, (raw) => {
      const r = raw as Record<string, unknown>;
      return typeof r.theme === 'string' ? { theme: `migrated-${r.theme}` } : null;
    });
    expect(migrated.get()).toEqual({ theme: 'migrated-legacy', volume: 0.5 });
  });

  it('set() after a corrupt load overwrites the corrupt file wholesale', () => {
    const { filePath, make } = freshFile<Prefs>('prefs.json', { theme: 'dark', volume: 0.5 });
    fs.writeFileSync(filePath, '{not json', 'utf8');
    const sf = make();
    expect(sf.get()).toEqual({ theme: 'dark', volume: 0.5 });
    sf.set({ theme: 'recovered', volume: 0.8 });
    expect(JSON.parse(fs.readFileSync(filePath, 'utf8'))).toEqual({ theme: 'recovered', volume: 0.8 });
    expect(make().get()).toEqual({ theme: 'recovered', volume: 0.8 });
  });

  it('update() returning a partial object replaces, not merges', () => {
    const { make } = freshFile<Prefs>('prefs.json', { theme: 'dark', volume: 0.5 });
    const sf = make();
    sf.update(() => ({ theme: 'only' } as Prefs));
    expect(sf.get()).toEqual({ theme: 'only' });
  });

  it('get() is idempotent (second load does not re-read disk)', () => {
    const { filePath, make } = freshFile<Prefs>('prefs.json', { theme: 'dark', volume: 0.5 });
    const sf = make();
    expect(sf.get().theme).toBe('dark');
    fs.writeFileSync(filePath, JSON.stringify({ theme: 'changed-on-disk' }), 'utf8');
    expect(sf.get().theme).toBe('dark');
  });
});
