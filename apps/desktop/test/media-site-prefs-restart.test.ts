import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { MediaService } from '../src/main/media';
import type { AppContext } from '../src/main/contracts';

const dirs: string[] = [];
const dbs: Db[] = [];

afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

function openDb(dir: string) {
  const db = new Db(path.join(dir, 'test.db'));
  dbs.push(db);
  return db;
}

function makeService(db: Db, mutedCalls: Array<[string, boolean]>) {
  const tabs = {
    get: (id: string) => ({ id, isMuted: false, url: 'https://music.example/' }),
    setMuted: (id: string, muted: boolean) => { mutedCalls.push([id, muted]); return Promise.resolve(); },
    list: () => [] as Array<{ id: string; url: string; isMuted: boolean }>,
    getTabWebContents: () => null,
  };
  return new MediaService({ db, tabs, bus: { emit() {} } } as unknown as AppContext);
}

describe('MediaService site mute prefs: persistence + restart', () => {
  it('persists muted site across a restart (new Db + new service)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-media-'));
    dirs.push(dir);
    const calls: Array<[string, boolean]> = [];
    const svc = makeService(openDb(dir), calls);
    svc.setSiteMuted('  Music.Example ', true);
    expect(svc.getSiteMuted('music.example')).toBe(true);
    // Simulated restart: fresh Db handle, fresh service.
    const db1 = dbs.pop()!;
    db1.close();
    const svc2 = makeService(openDb(dir), calls);
    expect(svc2.getSiteMuted('MUSIC.EXAMPLE')).toBe(true);
    expect(svc2.sitePrefs()).toEqual({ 'music.example': { muted: true } });
  });

  it('unmuting persists across restart and unsets the forced mute on new updates', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-media-'));
    dirs.push(dir);
    const calls: Array<[string, boolean]> = [];
    const svc = makeService(openDb(dir), calls);
    svc.setSiteMuted('news.example', true);
    const db1 = dbs.pop()!;
    db1.close();
    const svc2 = makeService(openDb(dir), calls);
    svc2.setSiteMuted('news.example', false);
    const db2 = dbs.pop()!;
    db2.close();
    const svc3 = makeService(openDb(dir), calls);
    expect(svc3.getSiteMuted('news.example')).toBe(false);
    svc3.update('tab1', { site: 'news.example', title: 'T' });
    expect(svc3.list()[0]?.muted).toBe(false);
  });

  it('unknown site returns null; blank site is a no-op (no row written)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-media-'));
    dirs.push(dir);
    const svc = makeService(openDb(dir), []);
    expect(svc.getSiteMuted('never-seen.example')).toBeNull();
    svc.setSiteMuted('   ', true);
    svc.setSiteMuted('', true);
    expect(svc.sitePrefs()).toEqual({});
    expect(svc.getSiteMuted('')).toBeNull();
  });

  it('corrupt/garbage prefs table falls back to null instead of throwing', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-media-'));
    dirs.push(dir);
    const db = openDb(dir);
    const svc = makeService(db, []);
    // Simulate a hand-corrupted row: non-numeric muted value.
    db.run("INSERT INTO media_site_prefs (site, muted) VALUES (?, ?)", 'broken.example', 'not-a-number' as never);
    expect(() => svc.getSiteMuted('broken.example')).not.toThrow();
    expect(() => svc.sitePrefs()).not.toThrow();
  });

  it('muted site forces mute on update even when page reports muted=false', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-media-'));
    dirs.push(dir);
    const calls: Array<[string, boolean]> = [];
    const svc = makeService(openDb(dir), calls);
    svc.setSiteMuted('music.example', true);
    svc.update('tab1', { site: 'music.example', title: 'Song', muted: false });
    expect(svc.list()[0]?.muted).toBe(true);
    expect(calls).toContainEqual(['tab1', true]);
  });
});
