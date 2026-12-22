import { describe, it, expect } from 'vitest';
import { localExtensionId, isValidExtensionDirId } from '../src/main/extension-package';

const rng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

describe('localExtensionId', () => {
  it('slug length boundary 39 / 40 / 41: plain up to 40, hashed beyond, always valid', () => {
    const at = (n: number) => localExtensionId('a'.repeat(n));
    expect(at(39)).toBe(`local-${'a'.repeat(39)}`);
    expect(at(40)).toBe(`local-${'a'.repeat(40)}`);
    expect(at(41)).toMatch(/^local-a{31}-[0-9a-f]{8}$/);
    for (const n of [39, 40, 41, 200]) expect(isValidExtensionDirId(at(n))).toBe(true);
  });

  it('names that only differ past the cut or in non-latin script get distinct ids', () => {
    expect(localExtensionId(`${'x'.repeat(40)} one`)).not.toBe(localExtensionId(`${'x'.repeat(40)} two`));
    expect(localExtensionId('日本語の拡張')).not.toBe(localExtensionId('Русское расширение'));
    expect(localExtensionId('🦊')).not.toBe(localExtensionId('🐼'));
  });

  it('ASCII ids are unchanged from v0.2.378 so existing installs keep matching', () => {
    expect(localExtensionId('Alpha')).toBe('local-alpha');
    expect(localExtensionId('  uBlock Origin Lite! ')).toBe('local-ublock-origin-lite');
  });

  for (const seed of [8, 88, 888]) {
    it(`seed ${seed}: 5000 random unicode names -> valid, deterministic, no collisions between distinct lossy names`, () => {
      const r = rng(seed);
      const pools = ['abcXYZ019 -_', 'ÄÖÜßéñ', '日本語拡張', 'Русский', '🦊🐼✨', '\u0000\u200b\t'];
      const seen = new Map<string, string>();
      // Oracle: two names may share an id only if both are pure ASCII with the same short canonical slug.
      const key = (n: string) => {
        const k = n.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
        return /^[\x00-\x7f]*$/.test(n) && k.length > 0 && k.length <= 40 ? `ascii:${k}` : `exact:${n}`;
      };
      let lossy = 0;
      for (let i = 0; i < 5000; i++) {
        const pool = [...pools[Math.floor(r() * pools.length)]];
        const name = Array.from({ length: 1 + Math.floor(r() * 60) }, () => pool[Math.floor(r() * pool.length)]).join('');
        const id = localExtensionId(name);
        expect(isValidExtensionDirId(id), JSON.stringify(name)).toBe(true);
        expect(localExtensionId(name)).toBe(id);
        if (key(name).startsWith('exact:')) lossy++;
        const prev = seen.get(id);
        if (prev !== undefined) expect(key(prev), `collision ${id}: ${JSON.stringify(prev)} vs ${JSON.stringify(name)}`).toBe(key(name));
        seen.set(id, name);
      }
      expect(lossy).toBeGreaterThan(1000);
    });
  }
});
