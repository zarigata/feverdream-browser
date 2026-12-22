import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

vi.mock('electron', () => ({ app: { getPath: () => os.tmpdir() }, dialog: {}, BrowserWindow: class {}, safeStorage: { isEncryptionAvailable: () => false }, net: {}, shell: {} }));
vi.mock('../src/main/logger', () => ({ log: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
const { SyncServiceImpl } = await import('../src/main/sync');
const { SettingsServiceImpl } = await import('../src/main/settings');

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
function mulberry32(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function settingsService() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-ss95-'));
  dirs.push(dir);
  return new SettingsServiceImpl(path.join(dir, 's.json'));
}
function applyViaSync(settings: InstanceType<typeof SettingsServiceImpl>, payload: Record<string, unknown>) {
  const s = Object.create(SyncServiceImpl.prototype) as Record<string, unknown>;
  Object.assign(s, { ctx: { settings }, cache: new Map() });
  const vault = { openForSync: () => payload };
  const records = [{ recordId: 'settings', deleted: false, version: 1, updatedAt: 1, ciphertext: 'c' }];
  (s.applyMergedSettings as (v: unknown, r: unknown[], b: null) => boolean).call(s, vault, records, null);
}

// Local profile with non-default choices on every probed key.
const LOCAL = { homepage: 'https://home.example/', searchEngineId: 'brave', density: 'compact', soundVolume: 0.8, showBookmarksBar: false, startupMode: 'newtab', themeId: 'midnight-studio' } as const;
const VALID: Record<keyof typeof LOCAL, unknown[]> = {
  homepage: ['https://other.example/', 'feverdream://newtab'], searchEngineId: ['google', 'duckduckgo'], density: ['comfortable'],
  soundVolume: [0.2, 1], showBookmarksBar: [true], startupMode: ['restore'], themeId: ['midnight-studio'],
};
const INVALID: unknown[] = ['bad', null, {}, [], 'javascript:alert(1)', 9999, -1, true];

describe('incoming synced settings: an invalid remote field never resets the local choice (seed 95)', () => {
  it('valid non-canonical forms still apply: legacy theme ids, DoH ids, padded URLs, clamped numbers (variation 97)', () => {
    const cases: [Record<string, unknown>, string, unknown][] = [
      [{ themeId: 'midnight' }, 'themeId', 'midnight-studio'],
      [{ themeId: 'paper-light' }, 'themeId', 'paper-editorial'],
      [{ dohProvider: 'cloudflare' }, 'dohProvider', 'https://cloudflare-dns.com/dns-query'],
      [{ homepage: ' https://new.example/ ' }, 'homepage', 'https://new.example/'],
      [{ accentColor: ' #445566 ' }, 'accentColor', '#445566'],
      [{ soundVolume: 1.0000001 }, 'soundVolume', 1],
      [{ autoSleepMinutes: 15.6 }, 'autoSleepMinutes', 15],
      [{ accentColor: 'not-a-colour' }, 'accentColor', '#112233'],
      [{ accentColor: '' }, 'accentColor', ''],
      [{ activeModId: 42 }, 'activeModId', 'my-mod'],
      [{ activeModId: null }, 'activeModId', null],
    ];
    for (const [payload, key, want] of cases) {
      const settings = settingsService();
      settings.set({ ...LOCAL, themeId: 'paper-editorial', dohProvider: 'https://dns.quad9.net/dns-query', accentColor: '#112233', activeModId: 'my-mod' } as never);
      applyViaSync(settings, payload);
      expect((settings.get() as unknown as Record<string, unknown>)[key], JSON.stringify(payload)).toEqual(want);
    }
  });

  it('one-key damage: {homepage: {}} keeps the local homepage', () => {
    const settings = settingsService();
    settings.set({ ...LOCAL } as never);
    applyViaSync(settings, { homepage: {}, density: 'comfortable' });
    expect(settings.get().homepage).toBe('https://home.example/');
    expect(settings.get().density).toBe('comfortable');
  });

  it('seeded mixed payloads: valid fields applied, invalid fields leave the local value (200 rounds)', () => {
    const rnd = mulberry32(95);
    const keys = Object.keys(LOCAL) as (keyof typeof LOCAL)[];
    for (let round = 0; round < 200; round++) {
      const settings = settingsService();
      settings.set({ ...LOCAL } as never);
      const payload: Record<string, unknown> = {};
      const expected: Record<string, unknown> = { ...LOCAL };
      for (const k of keys) {
        if (rnd() < 0.5) continue;
        if (rnd() < 0.5) {
          const v = VALID[k][Math.floor(rnd() * VALID[k].length)];
          payload[k] = v;
          expected[k] = v;
        } else {
          const v = INVALID[Math.floor(rnd() * INVALID.length)];
          payload[k] = v;
          // A value that happens to be valid for this key is applied: a boolean for a
          // boolean field, and a finite number for soundVolume (clamped to [0, 1], as set() does).
          if (k === 'showBookmarksBar' && typeof v === 'boolean') expected[k] = v;
          if (k === 'soundVolume' && typeof v === 'number' && Number.isFinite(v)) expected[k] = Math.min(1, Math.max(0, v));
        }
      }
      applyViaSync(settings, payload);
      const got = settings.get() as unknown as Record<string, unknown>;
      for (const k of keys) expect(got[k], `round ${round} ${k} payload=${JSON.stringify(payload)}`).toEqual(expected[k]);
    }
  });
});
