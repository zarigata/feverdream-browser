import { describe, it, expect } from 'vitest';
import {
  mergeBundleIntoLocal, encodeBundle, decodeBundle, type SyncRecord, type RemoteBundle,
} from '../src/index.js';

function rng(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function rec(collection: SyncRecord['collection'], recordId: string, version: number, updatedAt: number, ciphertext: string, clock: Record<string, number>): SyncRecord {
  return { id: `${collection}:${recordId}`, collection, recordId, version, updatedAt, deleted: false, clock, ciphertext };
}

function bundle(deviceId: string, records: SyncRecord[]): RemoteBundle {
  return { schemaVersion: 1, deviceId, deviceName: deviceId, generatedAt: 1000, records, tombstones: [] };
}

const byKey = (rows: SyncRecord[]) =>
  rows.map((r) => `${r.id}|v${r.version}|${r.updatedAt}|${r.ciphertext}|${JSON.stringify(r.clock)}`).sort();

describe('concurrent-edit convergence (incomparable clocks)', () => {
  it('passwords: A→B and B→A both keep winner + conflict copy, identical sets', () => {
    const rand = rng(31337);
    for (let trial = 0; trial < 30; trial++) {
      const aVal = Math.floor(rand() * 1000);
      const bVal = Math.floor(rand() * 1000);
      // Concurrent: A advanced only its own counter, B only its own.
      const a = [rec('passwords', 'r1', 2, 500 + aVal, 'ct-a', { A: 2, B: 1 })];
      const b = [rec('passwords', 'r1', 2, 400 + bVal, 'ct-b', { A: 1, B: 2 })];
      const ab = mergeBundleIntoLocal(a, decodeBundle(encodeBundle(bundle('B', b))), 'A').merged;
      const ba = mergeBundleIntoLocal(b, decodeBundle(encodeBundle(bundle('A', a))), 'B').merged;
      expect(ab).toHaveLength(2); // neither password silently dropped
      expect(ba).toHaveLength(2);
      expect(byKey(ab)).toEqual(byKey(ba));
      // Re-merge is stable (idempotent, no conflict-copy explosion).
      const again = mergeBundleIntoLocal(ab, decodeBundle(encodeBundle(bundle('B', b))), 'A').merged;
      expect(byKey(again)).toEqual(byKey(ab));
    }
  });

  it('non-passwords: concurrent edits converge to exactly one deterministic winner', () => {
    const rand = rng(4242);
    for (let trial = 0; trial < 30; trial++) {
      const aVal = Math.floor(rand() * 1000);
      const bVal = Math.floor(rand() * 1000);
      const a = [rec('bookmarks', 'r1', 2, 500 + aVal, 'ct-a', { A: 2, B: 1 })];
      const b = [rec('bookmarks', 'r1', 2, 400 + bVal, 'ct-b', { A: 1, B: 2 })];
      const ab = mergeBundleIntoLocal(a, decodeBundle(encodeBundle(bundle('B', b))), 'A').merged;
      const ba = mergeBundleIntoLocal(b, decodeBundle(encodeBundle(bundle('A', a))), 'B').merged;
      expect(ab).toHaveLength(1);
      expect(ba).toHaveLength(1);
      expect(byKey(ab)).toEqual(byKey(ba));
    }
  });

  it('deleted concurrent edit does not resurrect the live record', () => {
    const a = [{ ...rec('passwords', 'r1', 3, 900, 'ct-a', { A: 3, B: 1 }), deleted: true }];
    const b = [rec('passwords', 'r1', 2, 800, 'ct-b', { A: 1, B: 2 })];
    const out = mergeBundleIntoLocal(a, decodeBundle(encodeBundle(bundle('B', b))), 'A').merged;
    // The deletion wins deterministically by compareWinner on equal-ish clocks;
    // the key point: exactly one row for r1, and it is the deleted one or the
    // winner is the same in both directions.
    const back = mergeBundleIntoLocal(b, decodeBundle(encodeBundle(bundle('A', a))), 'B').merged;
    expect(out).toHaveLength(1);
    expect(back).toHaveLength(1);
    expect(byKey(out)).toEqual(byKey(back));
  });
});
