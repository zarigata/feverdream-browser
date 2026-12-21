import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { EventBus } from '../src/main/events';
import { SettingsServiceImpl } from '../src/main/settings';
import { ShieldsService } from '../src/main/shields';
import type { AppContext } from '../src/main/contracts';

async function setup(globalLevel: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-shieldprec-'));
  const settings = new SettingsServiceImpl(path.join(dir, 'settings.json'));
  settings.set({ defaultShieldLevel: globalLevel as never });
  const ctx = { db: new Db(path.join(dir, 's.db')), bus: new EventBus(), settings } as unknown as AppContext;
  const svc = new ShieldsService(ctx, { cacheDir: path.join(dir, 'cache') });
  await svc.init();
  return { svc, settings, dir };
}

describe('Shields per-site precedence', () => {
  it('stored off overrides global aggressive; other origins keep global', async () => {
    const { svc } = await setup('aggressive');
    svc.setLevel('https://blocked.example', 'off');
    expect(svc.siteReport('https://blocked.example').settings.level).toBe('off');
    expect(svc.siteReport('https://other.example').settings.level).toBe('aggressive');
  });
  it('invalid stored level falls back to global default', async () => {
    const { svc, settings } = await setup('standard');
    const ctxDb = (settings as unknown as { file: unknown }).file;
    void ctxDb;
    // Seed a corrupt stored site directly through the service's db via a fresh query path:
    const { db } = (svc as unknown as { ctx: { db: Db } }).ctx;
    db.run('INSERT INTO site_shields (origin, settings) VALUES (?, ?)', 'https://x.example', JSON.stringify({ level: 'nuclear' }));
    expect(svc.siteReport('https://x.example').settings.level).toBe('standard');
  });
  it('setting aggressive implies blockFingerprinting', async () => {
    const { svc } = await setup('standard');
    expect(svc.setLevel('https://y.example', 'aggressive').settings.blockFingerprinting).toBe(true);
  });
});
