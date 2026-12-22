import { describe, it, expect } from 'vitest';
import { formatDuration, formatBytes } from '../src/shared/url';

// Independent oracle: total seconds floored, split h/m/s.
const oracleDuration = (sec: number) => {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const t = Math.floor(sec);
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
};

describe('formatDuration / formatBytes oracle 269', () => {
  it('formatDuration boundaries -1, 0, +1, 59, 60, 3599, 3600, 86400+1s', () => {
    for (const v of [-1, -0.1, 0, 0.9, 1, 59, 59.9, 60, 61, 3599, 3600, 3601, 3661, 86401]) {
      expect(formatDuration(v), `v=${v}`).toBe(oracleDuration(v));
    }
    expect(formatDuration(NaN)).toBe('0:00');
    expect(formatDuration(Infinity)).toBe('0:00');
  });

  it('formatDuration exact: 3661s = 1:01:01, 60 = 1:00, 59 = 0:59', () => {
    expect(formatDuration(3661)).toBe('1:01:01');
    expect(formatDuration(60)).toBe('1:00');
    expect(formatDuration(59)).toBe('0:59');
  });

  it('formatBytes boundaries 0, 1, 1023, 1024, 1536, 1048576, TB cap', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(-5)).toBe('0 B');
    expect(formatBytes(NaN)).toBe('0 B');
    expect(formatBytes(1)).toBe('1 B');
    expect(formatBytes(1023)).toBe('1023 B');
    expect(formatBytes(1024)).toBe('1.0 KB');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(1048576)).toBe('1.0 MB');
    expect(formatBytes(1024 ** 5)).toBe('1024.0 TB'); // capped at TB
    expect(formatBytes(1024 ** 4)).toBe('1.0 TB');
  });

  it('formatBytes monotonic: value grows with bytes across thresholds', () => {
    const vals = [1, 1023, 1024, 1048575, 1048576, 1073741824];
    const out = vals.map(formatBytes);
    expect(out).toEqual(['1 B', '1023 B', '1.0 KB', '1024.0 KB', '1.0 MB', '1.0 GB']);
  });
});
