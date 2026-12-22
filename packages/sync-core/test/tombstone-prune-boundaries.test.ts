import { describe, it, expect } from 'vitest';
import {
  pruneTombstones, mergeBundleIntoLocal, TOMBSTONE_RETENTION_MS,
  type SyncRecord, type RemoteBundle,
} from '../src/index.js';

function rec(collection: SyncRecord['collection'], recordId: string, version: number, updatedAt: number, ciphertext: string, clock: Record<string, number>, deleted = false): SyncRecord {
  return { id: `${collection}:${recordId}`, collection, recordId, version, updatedAt, deleted, clock, ciphertext };
}

const bundle = (records: SyncRecord[], tombstones: RemoteBundle['tombstones'] = []): RemoteBundle =>
  ({ schemaVersion: 1, deviceId: 'B', deviceName: 'B', generatedAt: 1000, records, tombstones });

describe('pruneTombstones retention boundaries', () => {
  const now = 1_700_000_000_000;
  const cutoff = now - TOMBSTONE_RETENTION_MS;

  it('drops tombstones strictly older than cutoff; keeps at and above it', () => {
    const before = rec('bookmarks', 'old', 1, cutoff - 1, '', { A: 1 }, true);
    const at = rec('bookmarks', 'at', 1, cutoff, '', { A: 1 }, true);
    const after = rec('bookmarks', 'new', 1, cutoff + 1, '', { A: 1 }, true);
    expect(pruneTombstones([before, at, after], now).map((r) => r.recordId)).toEqual(['at', 'new']);
  });

  it('never prunes live records, however old', () => {
    const ancient = rec('bookmarks', 'live', 1, 0, 'ct', { A: 1 });
    expect(pruneTombstones([ancient], now)).toHaveLength(1);
  });

  it('custom retentionMs shifts the boundary by the same strict < rule', () => {
    const r = rec('bookmarks', 'x', 1, 999, '', { A: 1 }, true);
    expect(pruneTombstones([r], 1000, 1)).toHaveLength(1); // cutoff = 999, 999 < 999 is false -> kept
    expect(pruneTombstones([r], 1001, 1)).toHaveLength(0); // cutoff = 1000, 999 < 1000 -> dropped
  });
});

describe('tombstone-only bundle merge', () => {
  it('remote tombstone dominates an older local live record in both directions', () => {
    const local = [rec('bookmarks', 'r1', 1, 100, 'ct-live', { A: 1 })];
    const tombBundle = bundle([], [
      { collection: 'bookmarks', recordId: 'r1', clock: { A: 2 }, deletedAt: 200 },
    ]);
    const { merged, changed } = mergeBundleIntoLocal(local, tombBundle, 'A');
    expect(changed).toBe(true);
    expect(merged).toHaveLength(1);
    expect(merged[0]!.deleted).toBe(true);
    expect(merged[0]!.updatedAt).toBe(200);

    // A concurrent live edit (incomparable clock) must not resurrect silently
    // for a non-password: deterministic single winner, no duplicate rows.
    const concurrent = mergeBundleIntoLocal(
      [rec('bookmarks', 'r1', 2, 150, 'ct-concurrent', { B: 2 })],
      tombBundle, 'A',
    ).merged;
    expect(concurrent).toHaveLength(1);
  });

  it('tombstone summaries already present as records are not duplicated', () => {
    const local = [rec('bookmarks', 'r1', 2, 200, '', { A: 2 }, true)];
    const { merged, changed } = mergeBundleIntoLocal(local, bundle([], [
      { collection: 'bookmarks', recordId: 'r1', clock: { A: 2 }, deletedAt: 200 },
    ]), 'A');
    expect(merged).toHaveLength(1);
    expect(changed).toBe(false);
  });
});
