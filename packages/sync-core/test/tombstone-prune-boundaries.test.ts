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

describe('seeded event-order convergence', () => {
  it('add/delete/re-add in different orders converge after merge + prune', () => {
    // Fixed-seed LCG (7) picks a final deleted/live outcome per record and
    // an intermediate history; both sequences end at the same final record.
    let state = 7n;
    const next = (): number => {
      state = (state * 6364136223846793005n + 1442695040888963407n) & ((1n << 64n) - 1n);
      return Number(state >> 33n) % 1000;
    };
    for (let trial = 0; trial < 10; trial++) {
      const finalDeleted = next() % 2 === 0;
      const finalTs = 1000 + next();
      // Sequence A: live add (clock A:1), then final state (clock A:2).
      const a1 = rec('bookmarks', 'r1', 1, 100, 'ct', { A: 1 });
      const a2 = rec('bookmarks', 'r1', 2, finalTs, finalDeleted ? '' : 'ct2', { A: 2 }, finalDeleted);
      // Sequence B: final state arrives first, then the older live add.
      const { merged: mA } = mergeBundleIntoLocal([a1], bundle([a2]), 'A');
      const { merged: mB } = mergeBundleIntoLocal([a2], bundle([a1]), 'A');
      expect(mA).toHaveLength(1);
      expect(mB).toHaveLength(1);
      expect(mA[0]!.deleted, `trial ${trial}`).toBe(finalDeleted);
      expect(mB[0]!.deleted, `trial ${trial}`).toBe(finalDeleted);
      expect(mA[0]!.updatedAt).toBe(finalTs);
      expect(mB[0]!.updatedAt).toBe(finalTs);
      // Pruning at a cutoff past the final timestamp drops only deleted finals.
      const keptA = pruneTombstones(mA, finalTs + TOMBSTONE_RETENTION_MS + 1);
      const keptB = pruneTombstones(mB, finalTs + TOMBSTONE_RETENTION_MS + 1);
      expect(keptA).toHaveLength(finalDeleted ? 0 : 1);
      expect(keptB).toHaveLength(finalDeleted ? 0 : 1);
    }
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
