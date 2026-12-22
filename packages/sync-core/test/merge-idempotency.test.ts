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

function rec(collection: SyncRecord['collection'], recordId: string, version: number, updatedAt: number, dev: string, ciphertext: string, clock: Record<string, number>, deleted = false): SyncRecord {
  return { id: `${collection}:${recordId}`, collection, recordId, version, updatedAt, deleted, clock, ciphertext };
}

function genCase(rand: () => number, n: number) {
  const local: SyncRecord[] = [];
  const remote: SyncRecord[] = [];
  for (let i = 0; i < n; i++) {
    const collection = (['passwords', 'bookmarks', 'settings'] as const)[Math.floor(rand() * 3)];
    local.push(rec(collection, `r${i}`, 1, 100 + i, 'A', `ct-a-${i}`, { A: 1 }));
    remote.push(rec(collection, `r${i}`, 2, 200 + i, 'B', `ct-b-${i}`, { A: 1, B: 2 }));
  }
  const bundle: RemoteBundle = {
    schemaVersion: 1, deviceId: 'B', deviceName: 'B', generatedAt: 1000, records: remote, tombstones: [],
  };
  return { local, bundle };
}

describe('merge idempotency and convergence (seed 2026)', () => {
  it('merging the same bundle twice equals merging once, and second merge reports changed=false', () => {
    const rand = rng(2026);
    for (let trial = 0; trial < 20; trial++) {
      const { local, bundle } = genCase(rand, 1 + Math.floor(rand() * 15));
      const once = mergeBundleIntoLocal(local, decodeBundle(encodeBundle(bundle)), 'A');
      const twice = mergeBundleIntoLocal(once.merged, decodeBundle(encodeBundle(bundle)), 'A');
      expect(twice.merged).toEqual(once.merged);
      expect(twice.changed).toBe(false);
    }
  });

  it('A→B→A convergence: merging B into A then A into B yields the same record set', () => {
    const rand = rng(555);
    for (let trial = 0; trial < 20; trial++) {
      const { local: a, bundle } = genCase(rand, 1 + Math.floor(rand() * 10));
      const bAsLocal = bundle.records.map((r) => ({ ...r }));
      const bBundle: RemoteBundle = {
        schemaVersion: 1, deviceId: 'A', deviceName: 'A', generatedAt: 1000, records: a, tombstones: [],
      };
      const aMerged = mergeBundleIntoLocal(a, decodeBundle(encodeBundle(bundle)), 'A').merged;
      const bMerged = mergeBundleIntoLocal(bAsLocal, decodeBundle(encodeBundle(bBundle)), 'B').merged;
      const keys = (rows: SyncRecord[]) =>
        rows.map((r) => `${r.id}|v${r.version}|${r.updatedAt}|${r.ciphertext}`).sort();
      expect(keys(aMerged)).toEqual(keys(bMerged));
    }
  });

  it('empty bundle is a no-op (changed=false, same row set)', () => {
    const { local } = genCase(rng(1), 3);
    const empty: RemoteBundle = { schemaVersion: 1, deviceId: 'B', deviceName: 'B', generatedAt: 1, records: [], tombstones: [] };
    const out = mergeBundleIntoLocal(local, empty, 'A');
    expect(out.changed).toBe(false);
    // mergeBundles re-sorts; compare as a set, not insertion order.
    const byKey = (rows: SyncRecord[]) =>
      rows.map((r) => JSON.stringify(r)).sort();
    expect(byKey(out.merged)).toEqual(byKey(local));
  });
});
