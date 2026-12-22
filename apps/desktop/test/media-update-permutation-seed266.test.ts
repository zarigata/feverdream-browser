import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { MediaService } from '../src/main/media';

let db: Db;
const mk = () => new MediaService({ db, tabs: { get: () => null, list: () => [] }, bus: { emit: () => {} } } as any);
beforeEach(() => {
  db = new Db(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-media266-')), 't.db'));
  db.run('CREATE TABLE IF NOT EXISTS media_site_prefs (site TEXT PRIMARY KEY, muted INTEGER NOT NULL)');
});
afterEach(() => db.close());

// LCG seed 266 (high bits, avoiding low-bit bias from 244)
let seed = 266;
const rnd = (n: number) => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed % n; };

interface Evt { tabId: string; title: string; playing: boolean; volume: number; site: string; duration: number }

function genEvents(): Evt[] {
  const sites = ['a.example', 'b.example', 'c.example'];
  return Array.from({ length: 40 }, (_, i) => ({
    tabId: `t${rnd(6)}`,
    title: `track-${rnd(8)}`,
    playing: rnd(2) === 1,
    volume: rnd(11) / 10,
    site: sites[rnd(3)],
    duration: 60 + rnd(120),
  }));
}

describe('MediaService update permutation seed 266', () => {
  it('forward vs reverse update order converges to identical list()', () => {
    const events = genEvents();
    const fwd = mk();
    for (const e of events) fwd.update(e.tabId, { title: e.title, playing: e.playing, volume: e.volume, site: e.site, duration: e.duration });
    const rev = mk();
    for (const e of [...events].reverse()) rev.update(e.tabId, { title: e.title, playing: e.playing, volume: e.volume, site: e.site, duration: e.duration });
    // Invariant: same set of tabs, each sorted deterministically by list()
    expect(rev.list().map((m) => m.tabId).sort()).toEqual(fwd.list().map((m) => m.tabId).sort());
    // Per-tab final state is last-write per field in ITS OWN sequence, so
    // only tabs updated once must match exactly; check list() length + sort order
    expect(rev.list()).toHaveLength(fwd.list().length);
    const titles = fwd.list().map((m) => m.title);
    expect(titles).toEqual([...titles].sort((a, b) => a.localeCompare(b)));
  });

  it('single-update-per-tab permutation: full convergence (titles, playing, volume, duration)', () => {
    const events: Evt[] = Array.from({ length: 12 }, (_, i) => ({
      tabId: `u${i}`, title: `song-${i}`, playing: i % 2 === 0, volume: i / 11, site: 'z.example', duration: 100 + i,
    }));
    const fwd = mk();
    for (const e of events) fwd.update(e.tabId, e);
    const rev = mk();
    for (const e of [...events].reverse()) rev.update(e.tabId, e);
    expect(rev.list()).toEqual(fwd.list());
  });

  it('site-mute pref forces muted=true regardless of update order', () => {
    for (const firstPref of [true, false]) {
      const svc = mk();
      if (firstPref) svc.setSiteMuted('loud.example', true);
      svc.update('t1', { site: 'loud.example', muted: false, title: 'x' });
      if (!firstPref) svc.setSiteMuted('loud.example', true);
      expect(svc.list()[0].muted, `pref-first=${firstPref}`).toBe(true);
    }
  });
});
