import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { MediaService } from '../src/main/media';

let db: Db;
const mk = () => new MediaService({ db, bus: { emit: () => {} } } as any);
beforeEach(() => {
  db = new Db(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-media-')), 't.db'));
  db.run('CREATE TABLE IF NOT EXISTS media_site_prefs (site TEXT PRIMARY KEY, muted INTEGER NOT NULL DEFAULT 0)');
});
afterEach(() => db.close());

describe('MediaService site mute prefs', () => {
  it('persists across restart; normalization case/trim; unknown → null', () => {
    mk().setSiteMuted('  YouTube.COM ', true);
    const again = mk();
    expect(again.getSiteMuted('youtube.com')).toBe(true);
    expect(again.getSiteMuted('YOUTUBE.COM')).toBe(true);
    expect(again.getSiteMuted('vimeo.com')).toBeNull();
    expect(again.getSiteMuted('')).toBeNull();
    expect(again.sitePrefs()).toEqual({ 'youtube.com': { muted: true } });
    again.setSiteMuted('youtube.com', false);
    expect(mk().getSiteMuted('youtube.com')).toBe(false);
  });

  it('muted site forces muted on new reports; explicit muted=false overridden; other sites free', () => {
    mk().setSiteMuted('spotify.com', true);
    const svc = mk();
    svc.update('t1', { site: 'Spotify.com', title: 'Song', muted: false });
    expect(svc.list().find((m) => m.tabId === 't1')?.muted).toBe(true);
    svc.update('t2', { site: 'other.com', title: 'Free', muted: false });
    expect(svc.list().find((m) => m.tabId === 't2')?.muted).toBe(false);
    mk().setSiteMuted('spotify.com', false);
    svc.update('t1', { site: 'spotify.com', muted: false });
    expect(svc.list().find((m) => m.tabId === 't1')?.muted).toBe(false);
  });

  it('corrupt pref row (non-numeric muted) coerces via !!; missing table → null, set swallows', () => {
    db.run("INSERT INTO media_site_prefs (site, muted) VALUES ('weird.com', 'yes')");
    expect(mk().getSiteMuted('weird.com')).toBe(true);
    db.run('DROP TABLE media_site_prefs');
    expect(mk().getSiteMuted('weird.com')).toBeNull();
    expect(() => mk().setSiteMuted('weird.com', true)).not.toThrow();
    expect(mk().sitePrefs()).toEqual({});
  });

  it('list sorts playing first, then title/site case-insensitive; update defaults volume 1', () => {
    const svc = mk();
    svc.update('t1', { title: 'beta', playing: false });
    svc.update('t2', { title: 'Alpha', playing: true });
    svc.update('t3', { site: 'z.com', playing: true });
    expect(svc.list().map((m) => m.tabId)).toEqual(['t2', 't3', 't1']);
    expect(svc.list().find((m) => m.tabId === 't1')?.volume).toBe(1);
  });

  it('command: volume clamps −1→0, 1.5→1; seek clamps to duration; unknown command no-op', () => {
    const svc = mk();
    svc.update('t1', { playing: true, duration: 60, currentTime: 10 });
    svc.command('t1', { command: 'volume', value: -1 });
    expect(svc.list()[0].volume).toBe(0);
    svc.command('t1', { command: 'volume', value: 1.5 });
    expect(svc.list()[0].volume).toBe(1);
    svc.command('t1', { command: 'seek', value: 999 });
    expect(svc.list()[0].currentTime).toBe(60);
    svc.command('t1', { command: 'seek', value: -5 });
    expect(svc.list()[0].currentTime).toBe(0);
    svc.command('t1', { command: 'pause' });
    expect(svc.list()[0].playing).toBe(false);
    svc.command('ghost', { command: 'play' });
    expect(svc.list()).toHaveLength(1);
  });
});
