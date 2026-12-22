import { describe, it, expect } from 'vitest';
import {
  mergeBundles, sortRecords, syncRecordId, compareClocks,
  type SyncRecord, type VersionVector,
} from '../src/index';

const T0 = 1_700_000_000_000;

function rec(
  collection: SyncRecord['collection'], recordId: string,
  updatedAt: number, deleted: boolean, clock: VersionVector, version = 1,
  ciphertext = `ct-${recordId}-${updatedAt}`,
): SyncRecord {
  return { id: syncRecordId(collection, recordId), collection, recordId, version, updatedAt, deleted, clock, ciphertext };
}

/** Deterministic LCG (seed 7): each device edits a shared pool of records. */
function genDevice(seed: number, deviceId: string, n: number): SyncRecord[] {
  let s = seed >>> 0;
  const next = () => { s = (s * 1664525 + 1013904223) >>> 0; return s; };
  const pool = ['r1', 'r2', 'r3'];
  const collections: SyncRecord['collection'][] = ['passwords', 'bookmarks', 'history'];
  const out: SyncRecord[] = [];
  let t = T0;
  for (let i = 0; i < n; i++) {
    // Draw collection and recordId once: drawing twice in the object literal
    // would desync `id` from `collection`/`recordId` and break recordKey().
    const collection = collections[next() % 3]!;
    const recordId = pool[next() % 3]!;
    const clock: VersionVector = { [deviceId]: i + 1 };
    out.push(rec(collection, recordId, t, next() % 5 === 0, clock, i + 1));
    t += 1000;
  }
  return out;
}

describe('mergeBundles seeded convergence', () => {
  it('commutativity: merge(A,B) === merge(B,A) for two seeded devices', () => {
    const a = genDevice(7, 'dev-a', 20);
    const b = genDevice(7, 'dev-b', 20);
    expect(mergeBundles(a, b)).toEqual(mergeBundles(b, a));
    expect(mergeBundles(a, b)).toEqual(sortRecords(mergeBundles(a, b))); // sorted output
  });

  it('idempotency: merge(X, X) === merge(X, []) (X itself has duplicate keys)', () => {
    const a = genDevice(7, 'dev-a', 20);
    expect(mergeBundles(a, a)).toEqual(mergeBundles(a, []));
  });

  it('associativity of winners: grouping does not change the winning row per key', () => {
    // Conflict-copy sets may differ by grouping (a same-device superseded
    // version is only visible before it is collapsed), but the deterministic
    // winner for each (collection, recordId) must be identical.
    const a = genDevice(7, 'dev-a', 15);
    const b = genDevice(7, 'dev-b', 15);
    const c = genDevice(7, 'dev-c', 15);
    const winners = (rows: SyncRecord[]) =>
      Object.fromEntries(
        rows.filter((r) => !r.recordId.includes('-conflict-')).map((r) => [`${r.collection}:${r.recordId}`, r]),
      );
    expect(winners(mergeBundles(mergeBundles(a, b), c))).toEqual(winners(mergeBundles(a, mergeBundles(b, c))));
  });

  it('no record loss: every (collection,recordId) key in either input survives', () => {
    const a = genDevice(7, 'dev-a', 20);
    const b = genDevice(7, 'dev-b', 20);
    const merged = mergeBundles(a, b);
    const keys = new Set(merged.map((r) => `${r.collection}:${r.recordId}`));
    for (const r of [...a, ...b]) expect(keys.has(`${r.collection}:${r.recordId}`)).toBe(true);
  });

  it('concurrent password edits keep both: winner + conflict copy', () => {
    const local = [rec('passwords', 'p1', 100, false, { a: 1 }, 1, 'ct-local')];
    const remote = [rec('passwords', 'p1', 200, false, { b: 1 }, 1, 'ct-remote')];
    const merged = mergeBundles(local, remote);
    expect(merged).toHaveLength(2);
    expect(merged.find((r) => r.recordId === 'p1')!.updatedAt).toBe(200); // later timestamp wins
    expect(merged.some((r) => r.recordId.startsWith('p1-conflict-'))).toBe(true);
    // Argument order does not matter.
    expect(mergeBundles(remote, local)).toEqual(merged);
  });

  it('dominating clock wins regardless of updatedAt', () => {
    const old = rec('bookmarks', 'b1', 9999, false, { a: 1 }, 1);
    const newer = rec('bookmarks', 'b1', 1, false, { a: 2 }, 2);
    expect(compareClocks(newer.clock, old.clock)).toBe('after');
    expect(mergeBundles([old], [newer])[0]!.updatedAt).toBe(1);
    expect(mergeBundles([newer], [old])[0]!.updatedAt).toBe(1);
  });

  it('concurrent deleted passwords do not spawn conflict copies', () => {
    const local = [rec('passwords', 'p1', 100, true, { a: 1 })];
    const remote = [rec('passwords', 'p1', 200, false, { b: 1 })];
    const merged = mergeBundles(local, remote);
    expect(merged).toHaveLength(1);
    expect(merged[0]!.deleted).toBe(false); // later timestamp wins
  });
});
