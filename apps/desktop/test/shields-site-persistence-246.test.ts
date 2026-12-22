import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { ShieldsService } from '../src/main/shields';

let db: Db; let dir: string;
const settingsStub = { get: () => ({ defaultShieldLevel: 'standard', fingerprintNoise: false, httpsFirst: false, referrerTrimming: false }) } as any;
const mk = () => new ShieldsService({ db, settings: settingsStub, tabs: { get: () => null } } as any, { cacheDir: path.join(dir, 'cache') });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-shields246-'));
  db = new Db(path.join(dir, 't.db'));
  db.run('CREATE TABLE IF NOT EXISTS site_shields (origin TEXT PRIMARY KEY, settings TEXT NOT NULL)');
  db.run('CREATE TABLE IF NOT EXISTS shield_stats (origin TEXT PRIMARY KEY, blocked_total INTEGER NOT NULL DEFAULT 0, ads INTEGER NOT NULL DEFAULT 0, trackers INTEGER NOT NULL DEFAULT 0, scripts INTEGER NOT NULL DEFAULT 0, fingerprints INTEGER NOT NULL DEFAULT 0, https_upgrades INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0)');
});
afterEach(() => db.close());

describe('Shields site persistence 246', () => {
  it('setSite persists across restart; new instance resolves same settings', () => {
    mk().setSite('https://a.example/page', { level: 'aggressive' });
    const again = mk().siteReport('https://a.example/');
    expect(again.level).toBe('aggressive');
    expect(again.settings.enabled).toBe(true);
    expect(again.settings.blockFingerprinting).toBe(true); // aggressive implies
  });

  it('corrupt JSON row falls back to defaults, not crash', () => {
    db.run("INSERT INTO site_shields (origin, settings) VALUES ('https://bad.example', '{not json')");
    const r = mk().siteReport('https://bad.example/');
    expect(r.level).toBe('standard');
    expect(r.settings.enabled).toBe(true);
  });

  it('partial row: only known booleans honored; bogus level falls back to default', () => {
    db.run("INSERT INTO site_shields (origin, settings) VALUES ('https://p.example', ?)", JSON.stringify({ blockTrackers: false, level: 'bogus', enabled: 'yes' }));
    const r = mk().siteReport('https://p.example/');
    expect(r.settings.blockTrackers).toBe(false);
    expect(r.level).toBe('standard');
    expect(r.settings.enabled).toBe(true); // non-boolean enabled → level !== off
  });

  it('allowlist row disables shields; setLevel re-enables and clears allowlist', () => {
    const svc = mk();
    svc.setSite('https://allow.example', { allowlist: true });
    expect(mk().isSiteEnabled('https://allow.example').enabled).toBe(false);
    const r = svc.setLevel('https://allow.example', 'standard');
    expect(r.settings.allowlist).toBe(false);
    expect(r.settings.enabled).toBe(true);
  });

  it('level off persists and disables; resetSite restores defaults across restart', () => {
    mk().setLevel('https://off.example', 'off');
    expect(mk().isSiteEnabled('https://off.example').enabled).toBe(false);
    mk().resetSite('https://off.example');
    expect(mk().isSiteEnabled('https://off.example').enabled).toBe(true);
    expect(db.get<{ count: number }>('SELECT COUNT(*) AS count FROM site_shields')?.count).toBe(0);
  });

  it('aggressive → standard downgrade restores default fingerprinting (false)', () => {
    const svc = mk();
    svc.setSite('https://d.example', { level: 'aggressive' });
    expect(svc.siteReport('https://d.example').settings.blockFingerprinting).toBe(true);
    svc.setSite('https://d.example', { level: 'standard' });
    expect(svc.siteReport('https://d.example').settings.blockFingerprinting).toBe(false);
  });
});
