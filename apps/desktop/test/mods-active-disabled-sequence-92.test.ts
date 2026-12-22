import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { ModsService } from '../src/main/mods';
import type { AppContext } from '../src/main/contracts';

// Oracle: the renderer applies an active mod's theme only while it is enabled, so
// main-side assets (sounds) must follow the same rule, and anything that is not a
// usable active mod resolves exactly like activeModId = null (the default mod).
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

async function setup() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-act92-'));
  dirs.push(d);
  fs.mkdirSync(path.join(d, 'a', 'audio'), { recursive: true });
  fs.writeFileSync(path.join(d, 'a', 'audio', 'click.wav'), 'builtin');
  let settings: { activeModId: string | null } = { activeModId: null };
  const ctx = { settings: { get: () => settings, set: (p: Partial<typeof settings>) => { settings = { ...settings, ...p }; } } } as unknown as AppContext;
  const mk = () => new ModsService(ctx, { modsDir: path.join(d, 'mods'), assetsDir: path.join(d, 'a') });
  const s = mk();
  await s.init();
  const z = new AdmZip();
  z.addFile('manifest.json', Buffer.from(JSON.stringify({ id: 'seq-mod', name: 'S', version: '1.0.0', author: 'a', schemaVersion: 1 })));
  z.addFile('sounds/click.wav', Buffer.from('mod'));
  const f = path.join(d, 'm.fmod');
  z.writeZip(f);
  expect((await s.installFile(f))?.ok).toBe(true);
  return { d, s, mk, settings: () => settings };
}
const clickSource = (s: ModsService) => fs.readFileSync(s.resolveSound('click')!, 'utf8');

describe('active mod vs enabled flag across a sequence (variation 92)', () => {
  it('activate → disable → re-activate → enable → activate x2', async () => {
    const { s, settings } = await setup();
    const defaultId = (await (async () => { const x = s.activeMod(); return x?.manifest.id; })());
    await s.activate('seq-mod');
    expect([s.activeMod()?.manifest.id, clickSource(s)]).toEqual(['seq-mod', 'mod']);
    await s.setEnabled('seq-mod', false);
    expect([s.activeMod()?.manifest.id, clickSource(s)]).toEqual([defaultId, 'builtin']);
    await s.activate('seq-mod');
    expect([s.activeMod()?.manifest.id, clickSource(s)]).toEqual([defaultId, 'builtin']);
    expect(settings().activeModId).toBe('seq-mod');
    await s.setEnabled('seq-mod', true);
    expect([s.activeMod()?.manifest.id, clickSource(s)]).toEqual(['seq-mod', 'mod']);
    await s.activate('seq-mod');
    await s.activate('seq-mod');
    expect(s.activeMod()?.manifest.id).toBe('seq-mod');
  });

  it('active mod whose dir vanished before restart falls back to the default, like activeModId = null', async () => {
    const { d, s, mk } = await setup();
    await s.activate('seq-mod');
    fs.rmSync(path.join(d, 'mods', 'seq-mod'), { recursive: true });
    const restarted = mk();
    await restarted.init();
    const stale = restarted.activeMod();
    await restarted.activate(null);
    expect(stale).not.toBeNull();
    expect(stale).toEqual(restarted.activeMod());
    expect(clickSource(restarted)).toBe('builtin');
  });
});
