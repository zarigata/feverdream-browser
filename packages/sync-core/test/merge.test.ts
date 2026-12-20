import { describe, expect, it } from 'vitest';
import {
  bumpClock,
  compareClocks,
  computeNextClock,
  decodeBundle,
  dominates,
  encodeBundle,
  filterByCollection,
  incrementClock,
  mergeBundleIntoLocal,
  mergeBundles,
  mergeClocks,
  parseClock,
  pendingChangesFromRows,
  pruneTombstones,
  serializeClock,
  TOMBSTONE_RETENTION_MS,
  tombstonesFromRecords,
  type RemoteBundle,
  type SyncRecord,
  type VersionVector,
} from '../src/index';

function rec(partial: Partial<SyncRecord> & { collection: SyncRecord['collection']; recordId: string }): SyncRecord {
  const collection = partial.collection;
  const recordId = partial.recordId;
  return {
    id: `${collection}:${recordId}`,
    version: 1,
    updatedAt: 1000,
    deleted: false,
    clock: { a: 1 },
    ciphertext: `ct-${recordId}`,
    ...partial,
  };
}

function bundle(partial: Partial<RemoteBundle> = {}): RemoteBundle {
  return {
    schemaVersion: 1,
    deviceId: 'dev-a',
    deviceName: 'Device A',
    generatedAt: 5000,
    records: [],
    tombstones: [],
    ...partial,
  };
}

describe('version vector helpers', () => {
  it('detects equal, after, before and concurrent clocks', () => {
    expect(compareClocks({ a: 1 }, { a: 1 })).toBe('equal');
    expect(compareClocks({ a: 2, b: 1 }, { a: 1, b: 1 })).toBe('after');
    expect(compareClocks({ a: 1 }, { a: 2, b: 1 })).toBe('before');
    expect(compareClocks({ a: 2, b: 1 }, { a: 1, b: 2 })).toBe('concurrent');
    expect(compareClocks({ a: 1 }, { b: 1 })).toBe('concurrent');
    expect(compareClocks({}, {})).toBe('equal');
    expect(compareClocks({ a: 1 }, {})).toBe('after');
  });

  it('dominates only when entries are >=', () => {
    expect(dominates({ a: 2, b: 1 }, { a: 1, b: 1 })).toBe(true);
    expect(dominates({ a: 1 }, { a: 1 })).toBe(true);
    expect(dominates({ a: 2, b: 1 }, { a: 1, b: 2 })).toBe(false);
    expect(dominates({ a: 1 }, { a: 2 })).toBe(false);
  });

  it('merges clocks pointwise', () => {
    expect(mergeClocks({ a: 3, b: 1 }, { a: 1, c: 4 })).toEqual({ a: 3, b: 1, c: 4 });
    expect(mergeClocks(null, { x: 2 })).toEqual({ x: 2 });
  });

  it('bumps and increments without mutating inputs', () => {
    const base: VersionVector = { a: 1 };
    expect(incrementClock(base, 'a')).toEqual({ a: 2 });
    expect(bumpClock(base, 'b', 5)).toEqual({ a: 1, b: 5 });
    expect(computeNextClock(base, 'c')).toEqual({ a: 1, c: 1 });
    expect(base).toEqual({ a: 1 });
  });

  it('parses and canonically serializes clocks', () => {
    expect(parseClock('{"b":2,"a":1}')).toEqual({ b: 2, a: 1 });
    expect(parseClock('not json')).toEqual({});
    expect(parseClock('')).toEqual({});
    expect(serializeClock({ b: 2, a: 1 })).toBe('{"a":1,"b":2}');
  });
});

describe('mergeBundles', () => {
  it('keeps the dominating record regardless of argument order', () => {
    const older = rec({ collection: 'bookmarks', recordId: 'b1', clock: { a: 1 }, updatedAt: 100, ciphertext: 'old' });
    const newer = rec({ collection: 'bookmarks', recordId: 'b1', clock: { a: 1, b: 1 }, updatedAt: 200, ciphertext: 'new' });
    expect(mergeBundles([older], [newer])).toEqual([newer]);
    expect(mergeBundles([newer], [older])).toEqual([newer]);
  });

  it('keeps both records for concurrent password edits', () => {
    const a = rec({ collection: 'passwords', recordId: 'p1', clock: { a: 2 }, updatedAt: 200, ciphertext: 'from-a' });
    const b = rec({ collection: 'passwords', recordId: 'p1', clock: { b: 1 }, updatedAt: 100, ciphertext: 'from-b' });

    const ab = mergeBundles([a], [b]);
    const ba = mergeBundles([b], [a]);
    expect(ab).toHaveLength(2);
    expect(ba).toHaveLength(2);
    expect(ab).toEqual(ba);

    const winner = ab.find((r) => r.recordId === 'p1');
    const copy = ab.find((r) => r.recordId !== 'p1');
    expect(winner?.ciphertext).toBe('from-a');
    expect(copy?.ciphertext).toBe('from-b');
    // Latest device counter in b's clock is (b, 1)
    expect(copy?.recordId).toBe('p1-conflict-b-1');
    expect(copy?.id).toBe('passwords:p1-conflict-b-1');
    expect(copy?.collection).toBe('passwords');
    expect(copy?.clock).toEqual({ b: 1 });
  });

  it('picks the conflict winner by updatedAt then lexicographic device counter', () => {
    const a = rec({ collection: 'passwords', recordId: 'p1', clock: { a: 2 }, updatedAt: 200, ciphertext: 'from-a' });
    const b = rec({ collection: 'passwords', recordId: 'p1', clock: { b: 1 }, updatedAt: 300, ciphertext: 'from-b' });
    const merged = mergeBundles([a], [b]);
    expect(merged.find((r) => r.recordId === 'p1')?.ciphertext).toBe('from-b');
    expect(merged.find((r) => r.recordId === 'p1-conflict-a-2')?.ciphertext).toBe('from-a');

    // Equal timestamps: higher "deviceId:counter" key wins.
    const c = rec({ collection: 'passwords', recordId: 'p2', clock: { a: 1 }, updatedAt: 500, ciphertext: 'a' });
    const d = rec({ collection: 'passwords', recordId: 'p2', clock: { c: 1 }, updatedAt: 500, ciphertext: 'c' });
    const tie = mergeBundles([c], [d]);
    expect(tie.find((r) => r.recordId === 'p2')?.ciphertext).toBe('c');
    expect(tie.find((r) => r.recordId === 'p2-conflict-a-1')?.ciphertext).toBe('a');
  });

  it('does not create a conflict copy when one side is a tombstone', () => {
    const live = rec({ collection: 'passwords', recordId: 'p1', clock: { a: 1 }, updatedAt: 200, ciphertext: 'live' });
    const dead = rec({ collection: 'passwords', recordId: 'p1', clock: { b: 1 }, updatedAt: 300, deleted: true, ciphertext: 'live' });
    const merged = mergeBundles([live], [dead]);
    expect(merged).toHaveLength(1);
    expect(merged[0].deleted).toBe(true);
  });

  it('resolves concurrent non-password edits last-write-wins by updatedAt then deviceId', () => {
    const a = rec({ collection: 'bookmarks', recordId: 'b1', clock: { a: 1 }, updatedAt: 100, ciphertext: 'a' });
    const b = rec({ collection: 'bookmarks', recordId: 'b1', clock: { b: 1 }, updatedAt: 200, ciphertext: 'b' });
    expect(mergeBundles([a], [b])).toEqual([b]);
    expect(mergeBundles([b], [a])).toEqual([b]);

    const c = rec({ collection: 'bookmarks', recordId: 'b1', clock: { a: 1 }, updatedAt: 200, ciphertext: 'a' });
    const d = rec({ collection: 'bookmarks', recordId: 'b1', clock: { b: 1 }, updatedAt: 200, ciphertext: 'b' });
    // Tie on updatedAt -> lexicographic device counter "b:1" > "a:1"
    expect(mergeBundles([c], [d])[0].ciphertext).toBe('b');
    expect(mergeBundles([d], [c])[0].ciphertext).toBe('b');
  });

  it('is deterministic and order independent across multiple records', () => {
    const records: SyncRecord[] = [
      rec({ collection: 'settings', recordId: 'settings', clock: { a: 1 }, updatedAt: 10, ciphertext: 's1' }),
      rec({ collection: 'bookmarks', recordId: 'b2', clock: { a: 2 }, updatedAt: 20, ciphertext: 'b2' }),
      rec({ collection: 'bookmarks', recordId: 'b1', clock: { a: 1 }, updatedAt: 20, ciphertext: 'b1' }),
      rec({ collection: 'passwords', recordId: 'p1', clock: { a: 1, b: 1 }, updatedAt: 30, ciphertext: 'p1' }),
    ];
    const forward = mergeBundles([], records);
    const reversed = mergeBundles([], [...records].reverse());
    expect(forward).toEqual(reversed);
    expect(forward.map((r) => r.id)).toEqual(['bookmarks:b1', 'bookmarks:b2', 'passwords:p1', 'settings:settings']);
  });

  it('keeps tombstones and does not resurrect deleted records', () => {
    const dead = rec({ collection: 'history', recordId: 'h1', clock: { a: 2 }, updatedAt: 500, deleted: true, ciphertext: 'x' });
    const stale = rec({ collection: 'history', recordId: 'h1', clock: { a: 1 }, updatedAt: 100, ciphertext: 'x' });
    expect(mergeBundles([dead], [stale])).toEqual([dead]);
    expect(mergeBundles([], [dead])).toEqual([dead]);
  });

  it('merges a concurrent password edit into an existing conflict copy', () => {
    const a = rec({ collection: 'passwords', recordId: 'p1', clock: { a: 2 }, updatedAt: 300, ciphertext: 'a' });
    const b = rec({ collection: 'passwords', recordId: 'p1', clock: { b: 1 }, updatedAt: 200, ciphertext: 'b' });
    const c = rec({ collection: 'passwords', recordId: 'p1', clock: { c: 1 }, updatedAt: 100, ciphertext: 'c' });
    const merged = mergeBundles(mergeBundles([a], [b]), [c]);
    const recordIds = merged.map((r) => r.recordId);
    expect(recordIds).toContain('p1');
    expect(recordIds).toContain('p1-conflict-b-1');
    expect(new Set(merged.map((r) => r.ciphertext))).toEqual(new Set(['a', 'b', 'c']));
    expect(merged.find((r) => r.recordId === 'p1')?.ciphertext).toBe('a');
    // Deterministic against fresh merge of all three
    expect(mergeBundles([a, b, c], [])).toEqual(merged);
  });
});

describe('pruneTombstones', () => {
  it('drops tombstones older than the retention window and keeps recent ones and live records', () => {
    const now = 10_000_000_000;
    const oldTomb = rec({
      collection: 'passwords',
      recordId: 'old',
      deleted: true,
      updatedAt: now - TOMBSTONE_RETENTION_MS - 1,
    });
    const recentTomb = rec({
      collection: 'passwords',
      recordId: 'recent',
      deleted: true,
      updatedAt: now - TOMBSTONE_RETENTION_MS + 1000,
    });
    const live = rec({ collection: 'passwords', recordId: 'live', updatedAt: now - TOMBSTONE_RETENTION_MS * 2 });
    const pruned = pruneTombstones([oldTomb, recentTomb, live], now);
    expect(pruned.map((r) => r.recordId).sort()).toEqual(['live', 'recent']);

    const custom = pruneTombstones([oldTomb, recentTomb, live], now, 5000);
    expect(custom.map((r) => r.recordId)).toEqual(['live']);
  });
});

describe('mergeBundleIntoLocal', () => {
  it('reports changes and merges records', () => {
    const local = [rec({ collection: 'bookmarks', recordId: 'b1', clock: { a: 1 }, updatedAt: 100, ciphertext: 'a' })];
    const remote = bundle({
      records: [rec({ collection: 'bookmarks', recordId: 'b1', clock: { b: 1 }, updatedAt: 200, ciphertext: 'b' })],
    });
    const result = mergeBundleIntoLocal(local, remote, 'dev-a');
    expect(result.changed).toBe(true);
    expect(result.merged).toHaveLength(1);
    expect(result.merged[0].ciphertext).toBe('b');

    const again = mergeBundleIntoLocal(result.merged, remote, 'dev-a');
    expect(again.changed).toBe(false);
    expect(again.merged).toEqual(result.merged);
  });

  it('promotes bundle tombstone summaries into deletions', () => {
    const local = [rec({ collection: 'bookmarks', recordId: 'b1', clock: { a: 1 }, updatedAt: 100 })];
    const remote = bundle({
      records: [],
      tombstones: [{ collection: 'bookmarks', recordId: 'b1', clock: { b: 1 }, deletedAt: 200 }],
    });
    const result = mergeBundleIntoLocal(local, remote, 'dev-a');
    expect(result.changed).toBe(true);
    expect(result.merged).toHaveLength(1);
    expect(result.merged[0].deleted).toBe(true);
    expect(result.merged[0].updatedAt).toBe(200);
  });

  it('keeps conflicting passwords from the bundle', () => {
    const local = [rec({ collection: 'passwords', recordId: 'p1', clock: { a: 2 }, updatedAt: 200, ciphertext: 'a' })];
    const remote = bundle({
      records: [rec({ collection: 'passwords', recordId: 'p1', clock: { b: 1 }, updatedAt: 100, ciphertext: 'b' })],
    });
    const result = mergeBundleIntoLocal(local, remote, 'dev-a');
    expect(result.changed).toBe(true);
    expect(result.merged).toHaveLength(2);
  });
});

describe('encodeBundle / decodeBundle', () => {
  const sample = bundle({
    records: [
      rec({ collection: 'passwords', recordId: 'p1', clock: { a: 2 }, updatedAt: 1234, version: 3, ciphertext: 'cipher' }),
      rec({ collection: 'bookmarks', recordId: 'b1', clock: { a: 1 }, updatedAt: 99, deleted: true }),
    ],
    tombstones: [{ collection: 'bookmarks', recordId: 'b1', clock: { a: 1 }, deletedAt: 99 }],
  });

  it('round-trips a valid bundle', () => {
    const decoded = decodeBundle(encodeBundle(sample));
    expect(decoded).toEqual(sample);
  });

  it('rejects malformed JSON, wrong schema and bad collections', () => {
    expect(() => decodeBundle('{not json')).toThrow(/malformed JSON/i);
    expect(() => decodeBundle('null')).toThrow(/Invalid bundle/i);
    expect(() => decodeBundle(JSON.stringify({ ...sample, schemaVersion: 2 }))).toThrow(/schemaVersion/i);
    expect(() => decodeBundle(JSON.stringify({ ...sample, records: 'nope' }))).toThrow(/records/i);
    expect(() => decodeBundle(JSON.stringify({ ...sample, records: [{ ...sample.records[0], collection: 'evil' }] }))).toThrow(
      /collection/i,
    );
    expect(() =>
      decodeBundle(JSON.stringify({ ...sample, records: [{ ...sample.records[0], clock: { a: 'x' } }] })),
    ).toThrow(/clock/i);
    expect(() => decodeBundle(JSON.stringify({ ...sample, tombstones: [{ collection: 'bookmarks', recordId: 'x' }] }))).toThrow(
      /deletedAt/i,
    );
    expect(() => decodeBundle({} as unknown as string)).toThrow(/Invalid bundle/i);
  });

  it('derives tombstones and row helpers', () => {
    expect(tombstonesFromRecords(sample.records)).toEqual([
      { collection: 'bookmarks', recordId: 'b1', clock: { a: 1 }, deletedAt: 99 },
    ]);
    expect(filterByCollection(sample.records, 'passwords').map((r) => r.recordId)).toEqual(['p1']);
    const rows = pendingChangesFromRows([
      { id: 'passwords:p1', collection: 'passwords', recordId: 'p1', ciphertext: 'c', version: 2, deleted: false, updatedAt: 10, clock: '{"a":1}' },
    ]);
    expect(rows).toEqual([
      {
        id: 'passwords:p1',
        collection: 'passwords',
        recordId: 'p1',
        ciphertext: 'c',
        version: 2,
        deleted: false,
        updatedAt: 10,
        clock: { a: 1 },
      },
    ]);
  });
});
