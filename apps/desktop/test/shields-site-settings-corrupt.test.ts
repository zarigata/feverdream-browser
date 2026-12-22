import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { ShieldsService } from '../src/main/shields';
import type { AppContext, SettingsService } from '../src/main/contracts';

const dirs: string[] = [];
const dbs: Db[] = [];

afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  for (const dir of dirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

function settingsStub(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    get: () => ({
      defaultShieldLevel: 'standard',
      fingerprintNoise: false,
      httpsFirst: false,
      referrerTrimming: true,
      ...overrides,
    }),
  } as unknown as SettingsService;
}

function openService() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-sh-'));
  dirs.push(dir);
  const db = new Db(path.join(dir, 'test.db'));
  dbs.push(db);
  const ctx = { db, settings: settingsStub(), tabs: {} } as unknown as AppContext;
  return { db, dir, svc: new ShieldsService(ctx, { cacheDir: path.join(dir, 'cache') }) };
}

describe('ShieldsService site settings: corrupt stored rows and allowlist transitions', () => {
  it('garbage JSON in site_shields falls back to defaults', () => {
    const { db, svc } = openService();
    db.run("INSERT INTO site_shields (origin, settings) VALUES (?, ?)", 'https://bad.example', '{ not json');
    const report = svc.siteReport('https://bad.example');
    expect(report.level).toBe('standard');
    expect(report.enabled).toBe(true);
    expect(svc.isSiteEnabled('https://bad.example').enabled).toBe(true);
  });

  it('wrong-typed stored fields fall back per-field to defaults', () => {
    const { db, svc } = openService();
    db.run(
      "INSERT INTO site_shields (origin, settings) VALUES (?, ?)",
      'https://types.example',
      JSON.stringify({ level: 'nuclear', enabled: 'yes', blockScripts: 1, allowlist: 'true' }),
    );
    const report = svc.siteReport('https://types.example');
    expect(report.level).toBe('standard');
    expect(report.enabled).toBe(true);
    expect(report.settings.blockScripts).toBe(false);
    expect(report.settings.allowlist).toBe(false);
  });

  it('allowlist disables the site; raising the level re-enables and clears allowlist', async () => {
    const { svc } = openService();
    const off = svc.setSite('https://allow.example', { allowlist: true });
    expect(off.enabled).toBe(false);
    expect(off.settings.allowlist).toBe(true);
    expect(svc.isSiteEnabled('https://allow.example').enabled).toBe(false);
    const back = svc.setLevel('https://allow.example', 'standard');
    expect(back.enabled).toBe(true);
    expect(back.settings.allowlist).toBe(false);
    expect(svc.isSiteEnabled('https://allow.example').enabled).toBe(true);
  });

  it('level off forces enabled=false; aggressive implies fingerprint blocking', () => {
    const { svc } = openService();
    const off = svc.setSite('https://off.example', { level: 'off', enabled: true });
    expect(off.enabled).toBe(false);
    expect(off.settings.enabled).toBe(false);
    const agg = svc.setSite('https://agg.example', { level: 'aggressive' });
    expect(agg.enabled).toBe(true);
    expect(agg.settings.blockFingerprinting).toBe(true);
    // Explicit opt-out survives.
    const aggOff = svc.setSite('https://agg2.example', { level: 'aggressive', blockFingerprinting: false });
    expect(aggOff.settings.blockFingerprinting).toBe(false);
  });

  it('setSite persists across a restart and resetSite restores defaults', () => {
    const first = openService();
    first.svc.setSite('https://keep.example', { level: 'aggressive', blockTrackers: false });
    first.db.close();
    dbs.splice(dbs.indexOf(first.db), 1);
    const secondDb = new Db(path.join(first.dir, 'test.db'));
    dbs.push(secondDb);
    const ctx = { db: secondDb, settings: settingsStub(), tabs: {} } as unknown as AppContext;
    const svc2 = new ShieldsService(ctx, { cacheDir: path.join(first.dir, 'cache') });
    const report = svc2.siteReport('https://keep.example');
    expect(report.level).toBe('aggressive');
    expect(report.settings.blockTrackers).toBe(false);
    const reset = svc2.resetSite('https://keep.example');
    expect(reset.level).toBe('standard');
    expect(reset.settings.blockTrackers).toBe(true);
  });

  it('invalid origins never throw and report defaults', () => {
    const { svc } = openService();
    expect(svc.siteReport('not a url').origin).toBe('');
    expect(svc.isSiteEnabled('').enabled).toBe(false);
    expect(svc.setSite('ftp://bad.example', { level: 'aggressive' }).origin).toBe('');
  });
});
