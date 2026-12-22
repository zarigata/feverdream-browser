import { describe, it, expect } from 'vitest';

const rust = require('../../../native/core/index.cjs') as {
  clampSetting: (v: number | null | undefined, min: number, max: number, fallback: number, integer: boolean) => number;
  safePageUrlSetting: (v: string | null | undefined, fallback: string, allowEmpty: boolean) => string;
  boundCustomCssSetting: (css: string) => string;
};

// TS oracles transcribed from apps/desktop/src/main/settings.ts.
const numTs = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const clampTs = (v: unknown, min: number, max: number, fallback: number, integer = false) =>
  integer ? Math.floor(Math.max(min, Math.min(max, numTs(v, fallback)))) : Math.max(min, Math.min(max, numTs(v, fallback)));
const safePageUrlTs = (v: unknown, fallback: string, allowEmpty = false) => {
  if (typeof v !== 'string') return fallback;
  const t = v.trim();
  if (!t) return allowEmpty ? '' : fallback;
  return /^feverdream:\/\//i.test(t) || /^https?:\/\//i.test(t) || /^about:blank$/i.test(t) ? t : fallback;
};

describe('settings clamp boundaries (real call-site bounds)', () => {
  it('sidebarWidth [44, 80]: -1, 43, 44, 80, 81, 200', () => {
    for (const v of [-1, 43, 44, 45, 79, 80, 81, 200]) {
      expect(rust.clampSetting(v, 44, 80, 260, false)).toBe(clampTs(v, 44, 80, 260));
    }
    expect(rust.clampSetting(260, 44, 80, 260, false)).toBe(80);
  });

  it('soundVolume [0, 1]: -1, 0, 0.5, 1, 1.0001, 70', () => {
    for (const v of [-1, 0, 0.5, 1, 1.0001, 70]) {
      expect(rust.clampSetting(v, 0, 1, 0.33, false)).toBe(clampTs(v, 0, 1, 0.33));
    }
  });

  it('integer minute bounds [0, 1440]: floors fractions, clamps above', () => {
    for (const v of [-1, 0, 1.9, 1439.9, 1440, 1441, 2000]) {
      expect(rust.clampSetting(v, 0, 1440, 0, true)).toBe(clampTs(v, 0, 1440, 0, true));
    }
    expect(rust.clampSetting(1.9, 0, 1440, 0, true)).toBe(1);
    expect(rust.clampSetting(2000, 0, 1440, 0, true)).toBe(1440);
  });

  it('non-finite and missing values fall back (then clamp the fallback)', () => {
    expect(rust.clampSetting(NaN, 0, 1, 0.33, false)).toBe(0.33);
    expect(rust.clampSetting(Infinity, 0, 1, 0.33, false)).toBe(0.33);
    expect(rust.clampSetting(-Infinity, 0, 1, 0.33, false)).toBe(0.33);
    expect(rust.clampSetting(null, 44, 80, 260, false)).toBe(80); // fallback 260 clamped to max
    expect(rust.clampSetting(undefined, 44, 80, 260, false)).toBe(80);
  });
});

describe('safePageUrlSetting', () => {
  it('accepts feverdream/http(s)/about:blank case-insensitively, trims', () => {
    for (const ok of ['https://example.com/', 'HTTP://example.com/', 'feverdream://settings', '  https://example.com/  ', 'about:blank', 'ABOUT:BLANK']) {
      expect(rust.safePageUrlSetting(ok, 'feverdream://newtab', false)).toBe(safePageUrlTs(ok, 'feverdream://newtab'));
    }
  });

  it('rejects script/data/file and bare words to the fallback', () => {
    for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', 'example.com', 'feverdream:newtab', 'about:config']) {
      expect(rust.safePageUrlSetting(bad, 'feverdream://newtab', false)).toBe('feverdream://newtab');
    }
  });

  it('empty / missing honors allowEmpty', () => {
    expect(rust.safePageUrlSetting('', 'feverdream://newtab', true)).toBe('');
    expect(rust.safePageUrlSetting('', 'feverdream://newtab', false)).toBe('feverdream://newtab');
    expect(rust.safePageUrlSetting('   ', 'feverdream://newtab', true)).toBe('');
    expect(rust.safePageUrlSetting(null, 'feverdream://newtab', false)).toBe('feverdream://newtab');
    expect(rust.safePageUrlSetting(undefined, 'feverdream://newtab', true)).toBe('feverdream://newtab');
  });
});

describe('boundCustomCssSetting', () => {
  it('caps at 100,000 characters (chars, not bytes)', () => {
    expect(rust.boundCustomCssSetting('x'.repeat(100_000))).toHaveLength(100_000);
    expect(rust.boundCustomCssSetting('x'.repeat(100_001))).toHaveLength(100_000);
    expect(rust.boundCustomCssSetting('😀'.repeat(100_001))).toHaveLength(100_000);
    expect(rust.boundCustomCssSetting('a{}')).toBe('a{}');
  });
});
