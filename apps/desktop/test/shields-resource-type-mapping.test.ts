import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { ShieldsService } from '../src/main/shields';

function makeSvc() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-shields-'));
  const db = new Db(path.join(dir, 't.db'));
  db.run('CREATE TABLE IF NOT EXISTS site_shields (origin TEXT PRIMARY KEY, settings TEXT NOT NULL)');
  db.run('CREATE TABLE IF NOT EXISTS shield_stats (origin TEXT PRIMARY KEY, blocked_total INTEGER NOT NULL DEFAULT 0, ads INTEGER NOT NULL DEFAULT 0, trackers INTEGER NOT NULL DEFAULT 0, scripts INTEGER NOT NULL DEFAULT 0, fingerprints INTEGER NOT NULL DEFAULT 0, https_upgrades INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0)');
  const svc = new ShieldsService({ db, settings: { get: () => ({ defaultShieldLevel: 'standard', fingerprintNoise: false, httpsFirst: false, referrerTrimming: false }) } } as unknown as ConstructorParameters<typeof ShieldsService>[0], { cacheDir: dir });
  return { db, svc };
}

describe('ShieldsService resource-type mapping via shouldBlockRequest', () => {
  it('mainFrame variants are never blocked (document / main_frame / mainframe)', () => {
    const { db, svc } = makeSvc();
    svc.setSite('https://example.com', { blockScripts: true });
    for (const t of ['mainFrame', 'document', 'main_frame', 'mainframe', 'MAINFRAME']) {
      expect(svc.shouldBlockRequest('https://ads.example/x.js', 'https://example.com/', t).blocked).toBe(false);
    }
    db.close();
  });

  it('third-party scripts blocked when blockScripts; first-party not', () => {
    const { db, svc } = makeSvc();
    svc.setSite('https://example.com', { blockScripts: true });
    expect(svc.shouldBlockRequest('https://ads.example/x.js', 'https://example.com/', 'script').blocked).toBe(true);
    expect(svc.shouldBlockRequest('https://example.com/x.js', 'https://example.com/', 'script').blocked).toBe(false);
    // 'xmlhttprequest' maps to xhr, not script, so script-blocking does not apply.
    expect(svc.shouldBlockRequest('https://ads.example/x', 'https://example.com/', 'xmlhttprequest').blocked).toBe(false);
    db.close();
  });

  it('origin normalization: bare host resolves, non-http schemes and garbage allow', () => {
    const { db, svc } = makeSvc();
    svc.setSite('https://example.com', { blockScripts: true });
    expect(svc.shouldBlockRequest('https://ads.example/x.js', 'https://example.com/', 'script').blocked).toBe(true);
    expect(svc.shouldBlockRequest('https://ads.example/x.js', 'ftp://example.com/', 'script').blocked).toBe(false);
    expect(svc.shouldBlockRequest('javascript:alert(1)', 'https://example.com/', 'script').blocked).toBe(false);
    db.close();
  });
});
