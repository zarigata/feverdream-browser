import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

vi.mock('../src/main/logger', () => ({ log: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
import { SettingsServiceImpl, readEarlySettings } from '../src/main/settings';
import { parseLocalDnsRules, fitHostResolverRules, hostResolverRulesBudget } from '../src/shared/local-dns';

/** What index.ts hands to Chromium for a given settings file. */
function switchFor(file: string): string | null {
  const early = readEarlySettings(file);
  if (!early.localDnsEnabled) return null;
  return fitHostResolverRules(parseLocalDnsRules(early.localDnsRules).rules, hostResolverRulesBudget('linux')).value || null;
}

const RULES = '# home\n192.168.1.10 nas.home\nblock *.tracker.example\n0.0.0.0 ads.example.com';
const EXPECTED = 'MAP nas.home 192.168.1.10, MAP ads.example.com ^NOTFOUND, MAP *.tracker.example ^NOTFOUND';

describe('Local DNS: Settings UI save -> settings.json -> boot read -> Chromium switch', () => {
  it('rules saved through the settings service reach --host-resolver-rules after restart', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dns-e2e-'));
    const file = path.join(dir, 'settings.json');
    const svc = new SettingsServiceImpl(file);
    await svc.set({ localDnsEnabled: true, localDnsRules: RULES });
    expect(switchFor(file)).toBe(EXPECTED);
    await svc.set({ localDnsEnabled: false });
    expect(switchFor(file)).toBeNull();
  });

  it('a hand-edited settings.json with a UTF-8 BOM: what the UI shows is what Chromium gets', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-dns-bom-'));
    const file = path.join(dir, 'settings.json');
    fs.writeFileSync(file, '\uFEFF' + JSON.stringify({ localDnsEnabled: true, localDnsRules: RULES }));
    const ui = new SettingsServiceImpl(file).get();
    expect(ui.localDnsEnabled).toBe(true);
    expect(readEarlySettings(file).localDnsEnabled).toBe(ui.localDnsEnabled);
    expect(switchFor(file)).toBe(EXPECTED);
  });
});
