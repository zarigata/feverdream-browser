import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SettingsServiceImpl } from '../src/main/settings';
import { DEFAULT_SETTINGS } from '../src/shared/defaults';
import type { Settings } from '../src/shared/types';

const rng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

// Legacy theme ids are migration-only (they also clear a legacy accent), so
// theme/accent are excluded to keep "sequential == merged" a true equivalence.
const KEYS = (Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]).filter((k) => k !== 'themeId' && k !== 'accentColor');

function valuePool(k: keyof Settings): unknown[] {
  const d = DEFAULT_SETTINGS[k] as unknown;
  if (typeof d === 'boolean') return [true, false, 'true', 1, null];
  if (typeof d === 'number') return [d, d + 1, d - 1, 0, -1e9, 1e9, '5', null];
  if (typeof d === 'string') return [d, '', 'x', 'https://example.com/', 'javascript:alert(1)', 42, null];
  return [d, null, 'junk', 7];
}

let dir: string;
beforeEach(() => void (dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-setseq-'))));
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('SettingsService: sequential patches == merged patch (seeded)', () => {
  for (const seed of [1, 23, 456, 7890]) {
    it(`seed ${seed}: 300 sequences`, () => {
      const r = rng(seed);
      const pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)];
      for (let round = 0; round < 300; round++) {
        const patches: Record<string, unknown>[] = Array.from({ length: 1 + Math.floor(r() * 5) }, () => {
          const p: Record<string, unknown> = {};
          for (let j = 0; j < 1 + Math.floor(r() * 4); j++) {
            const k = pick(KEYS);
            p[k] = pick(valuePool(k));
          }
          if (r() < 0.2) p.__proto__junk = 'x';
          return p;
        });
        const fa = path.join(dir, `a${round}.json`);
        const fb = path.join(dir, `b${round}.json`);
        const a = new SettingsServiceImpl(fa);
        const prevs: Settings[] = [];
        a.subscribe((next: Settings, previous: Settings) => void prevs.push(previous, next));
        let last = a.get();
        for (const p of patches) last = a.set(p as Partial<Settings>);
        const b = new SettingsServiceImpl(fb);
        const merged = b.set(Object.assign({}, ...patches) as Partial<Settings>);
        const ctx = `seed=${seed} round=${round} ${JSON.stringify(patches)}`;
        expect(last, ctx).toEqual(merged);
        // Restart: disk round-trip is lossless.
        expect(new SettingsServiceImpl(fa).get(), ctx).toEqual(last);
        // Idempotent: re-applying the normalized state changes nothing.
        expect(a.set({ ...last }), ctx).toEqual(last);
        // Unknown keys never reach disk.
        const disk = JSON.parse(fs.readFileSync(fa, 'utf8'));
        expect(Object.keys(disk).filter((k) => !(k in DEFAULT_SETTINGS)), ctx).toEqual([]);
        // Listener chain: one event per set (+1 idempotent re-set); each previous equals the prior next.
        expect(prevs.length, ctx).toBe(2 * (patches.length + 1));
        for (let i = 2; i < prevs.length; i += 2) expect(prevs[i], ctx).toEqual(prevs[i - 1]);
      }
    });
  }
});
