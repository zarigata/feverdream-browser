import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

vi.mock('../src/main/logger', () => ({ log: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
import { SettingsServiceImpl, readEarlySettings } from '../src/main/settings';

function mulberry32(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const KEYS = ['dohEnabled', 'dohProvider', 'dohStrict', 'localDnsEnabled', 'localDnsRules', 'forceDark', 'language'] as const;
const VALUES: unknown[] = [true, false, 0, 1, 'true', '', 'cloudflare', 'quad9', 'https://dns.example/dns-query', 'pt-BR', 'en', null, [], {}, 'block a.example', 'x'.repeat(300_000), -1, NaN];

describe('boot-time settings read == settings service view (seed 40)', () => {
  it('seeded valid, partial, mistyped and byte-corrupted files agree on every early field', () => {
    const rnd = mulberry32(40);
    const pick = <T>(a: readonly T[]) => a[Math.floor(rnd() * a.length)];
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-early-diff-'));
    for (let round = 0; round < 300; round++) {
      const file = path.join(dir, `s${round}.json`);
      const obj: Record<string, unknown> = {};
      for (const k of KEYS) if (rnd() < 0.7) obj[k] = pick(VALUES);
      let text = JSON.stringify(obj);
      const mode = Math.floor(rnd() * 6);
      if (mode === 1) text = '\uFEFF' + text;
      if (mode === 2) text = text.slice(0, Math.floor(rnd() * text.length));
      if (mode === 3) text = JSON.stringify([obj]);
      if (mode === 4) text = '  \n' + text + '\n\n';
      if (mode === 5) text = text.replace(/:/, ':\u0000');
      fs.writeFileSync(file, text);
      const early = readEarlySettings(file);
      const ui = new SettingsServiceImpl(file).get() as unknown as Record<string, unknown>;
      for (const k of KEYS) expect(early[k], `round ${round} mode ${mode} key ${k}`).toEqual(ui[k]);
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('missing file and directory-in-place agree too', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-early-diff2-'));
    const missing = path.join(dir, 'nope.json');
    const asDir = path.join(dir, 'd.json');
    fs.mkdirSync(asDir);
    for (const f of [missing, asDir]) {
      const early = readEarlySettings(f);
      const ui = new SettingsServiceImpl(f).get() as unknown as Record<string, unknown>;
      for (const k of KEYS) expect(early[k], `${path.basename(f)} ${k}`).toEqual(ui[k]);
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
