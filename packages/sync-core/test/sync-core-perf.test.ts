import { describe, expect, it } from 'vitest';
import { pendingChangesFromRows, sortRecords, pruneTombstones, type SyncRecord } from '../src/index';

describe('sync-core workload baseline', () => {
  it('pendingChangesFromRows handles 10k rows without quadratic blowup', () => {
    const rows = Array.from({ length: 10_000 }, (_, i) => ({ id: `r${i}`, version: 1, updatedAt: 1000 + i }));
    const t0 = performance.now();
    const out = pendingChangesFromRows(rows as never);
    const elapsed = performance.now() - t0;
    expect(out.length).toBeGreaterThan(0);
    expect(elapsed).toBeLessThan(200);
  });
  it('sortRecords is deterministic for equal timestamps', () => {
    const base: SyncRecord = {
      id: 'x', collection: 'bookmarks', deviceId: 'd1', lamport: 1, wallClock: 1000,
      deleted: false, payload: {}, hash: 'h',
    } as SyncRecord;
    const a = { ...base, id: 'b' };
    const b = { ...base, id: 'a' };
    expect(sortRecords([a, b])).toEqual(sortRecords([b, a]));
    expect(sortRecords([a, b]).map((r) => r.id)).toEqual(['a', 'b']);
  });
  it('pruneTombstones cutoff boundary: exactly at cutoff kept, 1ms past dropped', () => {
    const now = 1_700_000_000_000;
    const cutoff = 30 * 24 * 60 * 60 * 1000;
    const mk = (id: string, ageMs: number): SyncRecord => ({
      id, collection: 'bookmarks', deviceId: 'd', lamport: 1, updatedAt: now - ageMs,
      deleted: true, payload: {}, hash: 'h',
    } as SyncRecord);
    const kept = pruneTombstones([mk('at', cutoff), mk('past', cutoff + 1), mk('before', cutoff - 1)], now);
    expect(kept.map((r) => r.id).sort()).toEqual(['at', 'before']);
  });
  it('pruneTombstones keeps fresh tombstones, drops old ones', () => {
    const now = 1_700_000_000_000;
    const fresh = { id: 'f', collection: 'bookmarks', deviceId: 'd', lamport: 1, updatedAt: now - 1000, deleted: true, payload: {}, hash: 'h' } as SyncRecord;
    const stale = { ...fresh, id: 's', updatedAt: now - 1000 * 60 * 60 * 24 * 365 } as SyncRecord;
    const kept = pruneTombstones([fresh, stale], now);
    expect(kept.map((r) => r.id)).toEqual(['f']);
  });
});
