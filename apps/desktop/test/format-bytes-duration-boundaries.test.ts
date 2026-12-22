import { describe, it, expect } from 'vitest';
import { formatBytes, formatDuration } from '../src/shared/url';

describe('formatBytes (-1, 0, +1 at unit boundaries)', () => {
  it('invalid and non-positive input collapses to 0 B', () => {
    expect(formatBytes(-1)).toBe('0 B');
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(NaN)).toBe('0 B');
    expect(formatBytes(Infinity)).toBe('0 B');
  });
  it('byte unit: 1 and 1023 stay in B', () => {
    expect(formatBytes(1)).toBe('1 B');
    expect(formatBytes(1023)).toBe('1023 B');
  });
  it('KB boundary: 1024 -> 1.0 KB, 1536 -> 1.5 KB, 1048575 -> 1024.0 KB', () => {
    expect(formatBytes(1024)).toBe('1.0 KB');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(1048575)).toBe('1024.0 KB');
  });
  it('MB/GB/TB boundaries', () => {
    expect(formatBytes(1048576)).toBe('1.0 MB');
    expect(formatBytes(1073741824)).toBe('1.0 GB');
    expect(formatBytes(1099511627776)).toBe('1.0 TB');
  });
  it('caps at TB for huge values', () => {
    expect(formatBytes(1024 ** 5)).toBe('1024.0 TB');
    expect(formatBytes(1024 ** 6)).toBe('1048576.0 TB');
  });
});

describe('formatDuration (-1, 0, +1 at minute/hour boundaries)', () => {
  it('invalid and negative input collapses to 0:00', () => {
    expect(formatDuration(-1)).toBe('0:00');
    expect(formatDuration(-0.5)).toBe('0:00');
    expect(formatDuration(NaN)).toBe('0:00');
    expect(formatDuration(Infinity)).toBe('0:00');
  });
  it('zero and sub-minute values', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(0.9)).toBe('0:00');
    expect(formatDuration(59)).toBe('0:59');
  });
  it('minute boundary: 60 -> 1:00, 61 -> 1:01, 3599 -> 59:59', () => {
    expect(formatDuration(60)).toBe('1:00');
    expect(formatDuration(61)).toBe('1:01');
    expect(formatDuration(3599)).toBe('59:59');
  });
  it('hour boundary: 3600 -> 1:00:00, 3661 -> 1:01:01, 86400 -> 24:00:00', () => {
    expect(formatDuration(3600)).toBe('1:00:00');
    expect(formatDuration(3661)).toBe('1:01:01');
    expect(formatDuration(86400)).toBe('24:00:00');
  });
  it('fractional seconds floor', () => {
    expect(formatDuration(61.9)).toBe('1:01');
    expect(formatDuration(3600.9)).toBe('1:00:00');
  });
});
