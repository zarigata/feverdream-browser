import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { EventBus } from '../src/main/events';
import { SettingsServiceImpl } from '../src/main/settings';
import { PermissionService } from '../src/main/permissions';
import type { AppContext } from '../src/main/contracts';

function setup(askBeforePermissions: boolean) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-permstore-'));
  const settings = new SettingsServiceImpl(path.join(dir, 'settings.json'));
  settings.set({ askBeforePermissions });
  const ctx = { db: new Db(path.join(dir, 'p.db')), bus: new EventBus(), settings } as unknown as AppContext;
  const svc = new PermissionService(ctx);
  return { svc, settings, db: ctx.db as Db };
}

describe('PermissionService stored decisions', () => {
  it('stored deny survives request; stored allow resolves true', async () => {
    const { svc } = setup(false);
    svc.set('https://a.example', 'camera', 'deny');
    svc.set('https://b.example', 'camera', 'allow');
    expect(await svc.request(null, 'https://a.example', 'camera')).toBe(false);
    expect(await svc.request(null, 'https://b.example', 'camera')).toBe(true);
    expect(svc.check('https://a.example', 'camera')).toBe('deny');
  });
  it('set(ask) deletes the stored row', () => {
    const { svc } = setup(true);
    svc.set('https://a.example', 'media', 'deny');
    svc.set('https://a.example', 'media', 'ask');
    expect(svc.check('https://a.example', 'media')).toBe('ask');
  });
});
