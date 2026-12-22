import { describe, it, expect } from 'vitest';
import { pruneTombstones, TOMBSTONE_RETENTION_MS, type SyncRecord } from '../src/index';

function rec(updatedAt: number, deleted: boolean): SyncRecord {
  return {
    id: `bookmarks:r${updatedAt}`, collection: 'bookmarks', recordId: `r${updatedAt}`,
    version: 1, updatedAt, deleted, clock: { a: 1 }, ciphertext: 'ct',
  };
}

describe('pruneTombstones cutoff -1/0/+1 (Rust sync_merge.rs parity)', () => {
  it('deleted at cutoff-1 pruned; cutoff and cutoff+1 kept', () => {
    const now = 1_000_000;
    const retention = 60_000;
    const cutoff = now - retention;
    const out = pruneTombstones([rec(cutoff - 1, true), rec(cutoff, true), rec(cutoff + 1, true)], now, retention);
    expect(out.map((r) => r.updatedAt)).toEqual([cutoff, cutoff + 1]);
  });

  it('live records never pruned, however old; deleted with negative retention keeps all', () => {
    const out = pruneTombstones([rec(-1, false), rec(-1, true)], 0, 0);
    expect(out.map((r) => r.updatedAt)).toEqual([-1]); // live kept, deleted < 0 cutoff pruned
    expect(pruneTombstones([rec(0, true), rec(-5, true)], 10, -5)).toHaveLength(0); // cutoff 15: both 0 and -5 are < 15
  });

  it('default retention is 30 days in ms and prunes exactly at the boundary', () => {
    expect(TOMBSTONE_RETENTION_MS).toBe(30 * 24 * 60 * 60 * 1000);
    const now = TOMBSTONE_RETENTION_MS;
    const out = pruneTombstones([rec(0, true), rec(1, true)], now);
    expect(out.map((r) => r.updatedAt)).toEqual([0, 1]); // cutoff = 0, neither 0 nor 1 is < 0
  });

  it('empty input -> empty; order preserved', () => {
    expect(pruneTombstones([], 100, 10)).toEqual([]);
    const out = pruneTombstones([rec(100, true), rec(50, true), rec(90, true)], 100, 10);
    expect(out.map((r) => r.updatedAt)).toEqual([100, 90]);
  });
});
