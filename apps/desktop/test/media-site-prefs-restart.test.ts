import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { MediaService } from '../src/main/media';

function makeSvc(dbPath: string) {
  const db = new Db(dbPath);
  db.run('CREATE TABLE IF NOT EXISTS media_site_prefs (site TEXT PRIMARY KEY, muted INTEGER NOT NULL)');
  const svc = new MediaService({ db, bus: { emit() {}, on() {} }, tabs: { get: () => null, list: () => [], setMuted() {}, getTabWebContents: () => null } } as unknown as ConstructorParameters<typeof MediaService>[0]);
  return { db, svc };
}

describe('MediaService site mute prefs across restart', () => {
  it('muted pref persists and forces newly-reported media muted on reopen', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-media-'));
    const p = path.join(dir, 't.db');
    const { db, svc } = makeSvc(p);
    svc.setSiteMuted('Example.COM', true);
    expect(svc.getSiteMuted('example.com')).toBe(true);
    db.close();
    // Restart: fresh service, same DB.
    const reopened = makeSvc(p);
    expect(reopened.svc.getSiteMuted('example.com')).toBe(true);
    reopened.svc.update('t1', { site: 'EXAMPLE.com', muted: false, title: 'Song' });
    expect(reopened.svc.list().find((m) => m.tabId === 't1')!.muted).toBe(true);
    reopened.db.close();
  });

  it('unmuted pref and unknown sites report null; setSiteMuted overwrites', () => {
    const { db, svc } = makeSvc(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-media2-')), 't.db'));
    expect(svc.getSiteMuted('unknown.example')).toBeNull();
    svc.setSiteMuted('a.example', true);
    svc.setSiteMuted('a.example', false);
    expect(svc.getSiteMuted('a.example')).toBe(false);
    svc.update('t1', { site: 'a.example', muted: false });
    expect(svc.list().find((m) => m.tabId === 't1')!.muted).toBe(false);
    db.close();
  });

  it('corrupt prefs row (muted=2) reads truthy; empty site is no-op', () => {
    const { db, svc } = makeSvc(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-media3-')), 't.db'));
    db.run('INSERT INTO media_site_prefs (site, muted) VALUES (?, ?)', 'weird.example', 2);
    expect(svc.getSiteMuted('weird.example')).toBe(true);
    svc.setSiteMuted('   ', true);
    expect(svc.sitePrefs()['']).toBeUndefined();
    db.close();
  });
});
