import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readEarlySettings } from '../src/main/settings';
import { DEFAULT_SETTINGS } from '../src/shared/defaults';
import { MAX_LOCAL_DNS_TEXT } from '../src/shared/local-dns';

let dir: string;
let file: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-early-'));
  file = path.join(dir, 'settings.json');
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const d = DEFAULT_SETTINGS;
const defaults = {
  dohEnabled: d.dohEnabled, dohProvider: d.dohProvider, dohStrict: d.dohStrict,
  localDnsEnabled: d.localDnsEnabled, localDnsRules: d.localDnsRules, forceDark: d.forceDark, language: d.language,
};

describe('readEarlySettings (pre-ready boot read)', () => {
  it('missing, empty, truncated, null, array and scalar files all boot with defaults', () => {
    expect(readEarlySettings(file)).toEqual(defaults);
    for (const body of ['', '{"dohEnabled": tr', 'null', '[]', '42', '"x"']) {
      fs.writeFileSync(file, body);
      expect(readEarlySettings(file), JSON.stringify(body)).toEqual(defaults);
    }
  });

  it('wrong-typed values fall back exactly like the settings service', () => {
    fs.writeFileSync(file, JSON.stringify({ dohEnabled: 'false', dohStrict: 'yes', localDnsEnabled: 1, localDnsRules: ['x'], forceDark: 'on', dohProvider: 42 }));
    expect(readEarlySettings(file)).toEqual(defaults);
  });

  it('tampered provider never reaches the resolver; valid values survive', () => {
    fs.writeFileSync(file, JSON.stringify({ dohEnabled: true, dohProvider: 'file:///etc/passwd', dohStrict: true }));
    const r = readEarlySettings(file);
    expect(r.dohProvider).toBe(d.dohProvider);
    expect(r).toMatchObject({ dohEnabled: true, dohStrict: true });
  });

  it('rule text is capped at MAX_LOCAL_DNS_TEXT (-1 / 0 / +1)', () => {
    for (const n of [MAX_LOCAL_DNS_TEXT - 1, MAX_LOCAL_DNS_TEXT, MAX_LOCAL_DNS_TEXT + 1]) {
      fs.writeFileSync(file, JSON.stringify({ localDnsEnabled: true, localDnsRules: 'a'.repeat(n) }));
      // A single line longer than the cap crosses it and is dropped whole, not cut.
      expect(readEarlySettings(file).localDnsRules.length).toBe(n <= MAX_LOCAL_DNS_TEXT ? n : 0);
    }
  });
});
