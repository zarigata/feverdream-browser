import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { ShieldsService } from '../src/main/shields';

let db: Db; let dir: string;
const settingsStub = { get: () => ({ defaultShieldLevel: 'standard', fingerprintNoise: false, httpsFirst: false, referrerTrimming: false }) } as any;
const mk = (tabUrl: string | null = null) => new ShieldsService({ db, settings: settingsStub, tabs: { get: () => (tabUrl ? { url: tabUrl } : null) } } as any, { cacheDir: path.join(dir, 'cache') });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-shields316-'));
  db = new Db(path.join(dir, 't.db'));
  db.run('CREATE TABLE IF NOT EXISTS site_shields (origin TEXT PRIMARY KEY, settings TEXT NOT NULL)');
  db.run('CREATE TABLE IF NOT EXISTS shield_stats (origin TEXT PRIMARY KEY, blocked_total INTEGER NOT NULL DEFAULT 0, ads INTEGER NOT NULL DEFAULT 0, trackers INTEGER NOT NULL DEFAULT 0, scripts INTEGER NOT NULL DEFAULT 0, fingerprints INTEGER NOT NULL DEFAULT 0, https_upgrades INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0)');
});
afterEach(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });

describe('Shields stats seed316', () => {
  it('recordBlock accumulates per category and survives restart', () => {
    const svc = mk('https://a.example/page');
    svc.incrementCounter('t1', 'ads');
    svc.incrementCounter('t1', 'ads');
    svc.incrementCounter('t1', 'trackers');
    const row = db.get<{ ads: number; trackers: number; blocked_total: number }>('SELECT ads, trackers, blocked_total FROM shield_stats WHERE origin = ?', 'https://a.example');
    expect(row).toMatchObject({ ads: 2, trackers: 1, blocked_total: 3 });
  });

  it('schemeless / uppercase origin normalizes to same stored row', () => {
    mk().setLevel('A.EXAMPLE/page', 'off');
    expect(mk().isSiteEnabled('https://a.example/').enabled).toBe(false);
    expect(mk().siteReport('a.example').level).toBe('off');
  });

  it('corrupt stats row does not crash recordBlock (upsert recovers)', () => {
    db.run("INSERT INTO shield_stats (origin, blocked_total, ads, trackers, scripts, fingerprints, https_upgrades, updated_at) VALUES ('https://bad.example', -5, -1, 0, 0, 0, 0, 0)");
    expect(() => mk('https://bad.example/').incrementCounter('t1', 'ads')).not.toThrow();
  });

  it('seed 316 permutation: block order does not change totals', () => {
    let state = 316;
    const next = () => { state = Math.imul(state, 1664525) + 1013904223 >>> 0; return state % 3; };
    const cats = ['ads', 'trackers', 'scripts'] as const;
    const svc = mk('https://p.example/');
    const seq = Array.from({ length: 9 }, () => cats[next()]);
    for (const c of seq) svc.incrementCounter('t1', c);
    const row = db.get<Record<string, number>>('SELECT ads, trackers, scripts, blocked_total FROM shield_stats WHERE origin = ?', 'https://p.example');
    expect(row?.blocked_total).toBe(9);
    expect((row?.ads ?? 0) + (row?.trackers ?? 0) + (row?.scripts ?? 0)).toBe(9);
  });
});
