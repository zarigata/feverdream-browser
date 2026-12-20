import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { EventBus } from '../src/main/events';
import { SettingsServiceImpl } from '../src/main/settings';
import { SidebarService } from '../src/main/sidebar';
import { GroupsRepo } from '../src/main/groups';
import { DEFAULT_SETTINGS } from '../src/shared/defaults';
import type { AppContext } from '../src/main/contracts';

let tmp = '';
let db: Db | undefined;

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-settings-test-'));
});

afterEach(() => {
  db?.close();
  db = undefined;
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
});

function makeCtx(): AppContext {
  db = new Db(path.join(tmp, 'test.db'));
  const settings = new SettingsServiceImpl(path.join(tmp, 'settings.json'));
  return { db, bus: new EventBus(), settings, settingsPath: path.join(tmp, 'settings.json') } as unknown as AppContext;
}

describe('SettingsService normalization', () => {
  it('recovers from corrupt on-disk fields without throwing or wiping valid ones', () => {
    const file = path.join(tmp, 'settings.json');
    fs.writeFileSync(
      file,
      JSON.stringify({
        themeId: 'nord-frost',
        accentColor: 42,
        density: 'spacious',
        sidebarWidth: 'wide',
        soundVolume: 'loud',
        tabLayout: 42,
        homepage: 'file:///etc/passwd',
        newTabUrl: 'javascript:alert(1)',
        customSearchUrl: 'javascript:1',
        unknownKey: { nested: true },
      }),
      'utf8',
    );
    const svc = new SettingsServiceImpl(file);
    const s = svc.get();
    expect(s.themeId).toBe('nord-frost');
    expect(s.density).toBe('spacious');
    expect(s.accentColor).toBe('');
    expect(s.sidebarWidth).toBe(DEFAULT_SETTINGS.sidebarWidth);
    expect(s.soundVolume).toBe(DEFAULT_SETTINGS.soundVolume);
    expect(s.tabLayout).toBe(DEFAULT_SETTINGS.tabLayout);
    expect(s.homepage).toBe(DEFAULT_SETTINGS.homepage);
    expect(s.newTabUrl).toBe(DEFAULT_SETTINGS.newTabUrl);
    expect(s.customSearchUrl).toBe(DEFAULT_SETTINGS.customSearchUrl);
    expect('unknownKey' in s).toBe(false);
  });

  it('maps legacy theme ids and clears the legacy brand-rose accent', () => {
    const file = path.join(tmp, 'settings.json');
    fs.writeFileSync(file, JSON.stringify({ themeId: 'gx-neon', accentColor: '#ff5d8f' }), 'utf8');
    const svc = new SettingsServiceImpl(file);
    expect(svc.get().themeId).toBe('midnight-studio');
    expect(svc.get().accentColor).toBe('');
  });

  it('sanitizes bad patches passed to set() and clamps numeric ranges', () => {
    const svc = new SettingsServiceImpl(path.join(tmp, 'settings.json'));
    const next = svc.set({
      themeId: 'midnight-studio',
      accentColor: 'not-a-color' as unknown as string,
      density: 'gigantic' as unknown as 'compact',
      tabLayout: 'mega' as unknown as 'horizontal',
      sidebarWidth: 500,
      soundVolume: -3,
      autoSleepMinutes: NaN,
      homepage: 'javascript:alert(1)',
      newTabUrl: 'file:///etc/passwd',
    } as never);
    expect(next.accentColor).toBe('');
    expect(next.density).toBe('comfortable');
    expect(next.tabLayout).toBe('horizontal');
    expect(next.sidebarWidth).toBe(80);
    expect(next.soundVolume).toBe(0);
    expect(next.autoSleepMinutes).toBe(DEFAULT_SETTINGS.autoSleepMinutes);
    expect(next.homepage).toBe(DEFAULT_SETTINGS.homepage);
    expect(next.newTabUrl).toBe(DEFAULT_SETTINGS.newTabUrl);
    // Persisted JSON remains parseable.
    expect(() => JSON.parse(fs.readFileSync(path.join(tmp, 'settings.json'), 'utf8'))).not.toThrow();
  });
});

describe('SidebarService input hardening', () => {
  it('rejects non-http(s) URLs and coerces empty names', () => {
    const ctx = makeCtx();
    const svc = new SidebarService(ctx);
    expect(() => svc.add({ name: 'Bad', url: 'javascript:alert(1)' })).toThrow();
    expect(() => svc.add({ name: 'Empty', url: '' })).toThrow();
    expect(() => svc.add({ name: 'File', url: 'file:///etc/passwd' })).toThrow();

    const ok = svc.add({ name: '', url: 'https://keep.example/' });
    expect(ok.name).toBe('https://keep.example/');
    expect(ok.url).toBe('https://keep.example/');
    expect(svc.update(ok.id, { url: 'javascript:alert(1)' })).toBeNull();
    expect(svc.list().some((a) => a.url === 'https://keep.example/')).toBe(true);
  });
});

describe('GroupsRepo input hardening', () => {
  it('falls back on non-string or non-hex inputs', () => {
    const ctx = makeCtx();
    const repo = new GroupsRepo(ctx);
    const g = repo.create('', 42 as unknown as string);
    expect(g.name).toBe('Group');
    expect(g.color).toBe('#ff5d8f');
    const updated = repo.update(g.id, { color: 'not-a-color' as unknown as string });
    expect(updated?.color).toBe('#ff5d8f');
  });
});

describe('DoH provider normalization', () => {
  it('maps provider ids to HTTPS URLs and rejects non-HTTPS values', () => {
    const svc = new SettingsServiceImpl(path.join(tmp, 'settings.json'));
    expect(svc.set({ dohProvider: 'quad9' }).dohProvider).toBe('https://dns.quad9.net/dns-query');
    expect(svc.set({ dohProvider: 'https://dns.google/dns-query' }).dohProvider).toBe('https://dns.google/dns-query');
    expect(svc.set({ dohProvider: 'javascript:alert(1)' }).dohProvider).toBe(DEFAULT_SETTINGS.dohProvider);
  });
});
