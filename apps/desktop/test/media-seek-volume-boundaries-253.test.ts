import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { MediaService } from '../src/main/media';

let db: Db;
const mk = () => new MediaService({ db, tabs: { get: () => null, list: () => [] }, bus: { emit: () => {} } } as any);
beforeEach(() => {
  db = new Db(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fd-media253-')), 't.db'));
  db.run('CREATE TABLE IF NOT EXISTS media_site_prefs (site TEXT PRIMARY KEY, muted INTEGER NOT NULL)');
});
afterEach(() => db.close());

const oracleVolume = (v: number) => Math.max(0, Math.min(1, v));
const oracleSeek = (v: number, duration: number) => Math.max(0, Math.min(duration || Number.MAX_SAFE_INTEGER, v));

describe('MediaService seek/volume 253', () => {
  it('volume clamps -1/0/+1 and fractions; non-finite ignored', () => {
    const svc = mk();
    svc.update('t1', { duration: 100 });
    for (const v of [-1, -0.1, 0, 0.5, 1, 1.1, 2]) {
      svc.command('t1', { command: 'volume', value: v } as any);
      expect(svc.list()[0].volume, `v=${v}`).toBe(oracleVolume(v));
    }
    svc.command('t1', { command: 'volume', value: NaN } as any);
    expect(svc.list()[0].volume).toBe(1);
  });

  it('seek clamps to duration: -1 → 0, 0 → 0, 1 → 1, duration+1 → duration', () => {
    const svc = mk();
    svc.update('t1', { duration: 100 });
    for (const v of [-1, 0, 1, 99, 100, 101]) {
      svc.command('t1', { command: 'seek', value: v } as any);
      expect(svc.list()[0].currentTime, `v=${v}`).toBe(oracleSeek(v, 100));
    }
  });

  it('seek with duration 0 is unbounded above (duration || MAX_SAFE_INTEGER)', () => {
    const svc = mk();
    svc.update('t1', { duration: 0 });
    svc.command('t1', { command: 'seek', value: 1e6 } as any);
    expect(svc.list()[0].currentTime).toBe(1e6);
    svc.command('t1', { command: 'seek', value: -1 } as any);
    expect(svc.list()[0].currentTime).toBe(0);
  });

  it('command on unknown tab is no-op; play/pause/toggle/mute flip exactly once per call', () => {
    const svc = mk();
    svc.command('ghost', { command: 'play' } as any);
    expect(svc.list()).toHaveLength(0);
    svc.update('t1', { playing: false, muted: false });
    svc.command('t1', { command: 'play' } as any);
    expect(svc.list()[0].playing).toBe(true);
    svc.command('t1', { command: 'play' } as any);
    expect(svc.list()[0].playing).toBe(true);
    svc.command('t1', { command: 'toggle' } as any);
    expect(svc.list()[0].playing).toBe(false);
    svc.command('t1', { command: 'mute' } as any);
    expect(svc.list()[0].muted).toBe(true);
  });
});
