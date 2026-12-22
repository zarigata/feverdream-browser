// @feverdream/sync-core — pure, deterministic sync data model and merge logic.
// No Electron or filesystem imports: everything here is portable and unit tested.

export type CollectionName = 'bookmarks' | 'passwords' | 'settings' | 'history' | 'openTabs' | 'mods';

export const COLLECTIONS: readonly CollectionName[] = ['bookmarks', 'passwords', 'settings', 'history', 'openTabs', 'mods'];

const COLLECTION_SET = new Set<string>(COLLECTIONS);

/** deviceId -> monotonically increasing logical counter. */
export type VersionVector = Record<string, number>;

export interface SyncRecord {
  /** Usually `${collection}:${recordId}`. */
  id: string;
  collection: CollectionName;
  recordId: string;
  version: number;
  updatedAt: number;
  deleted: boolean;
  clock: VersionVector;
  /** Sealed payload (opaque to sync-core). */
  ciphertext: string;
}

export interface Tombstone {
  collection: CollectionName;
  recordId: string;
  clock: VersionVector;
  deletedAt: number;
}

export interface RemoteBundle {
  schemaVersion: 1;
  deviceId: string;
  deviceName: string;
  generatedAt: number;
  records: SyncRecord[];
  tombstones: Tombstone[];
}

export const BUNDLE_SCHEMA_VERSION = 1;
export const TOMBSTONE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export type ClockRelation = 'equal' | 'before' | 'after' | 'concurrent';

// ---------------------------------------------------------------------------
// Version vectors
// ---------------------------------------------------------------------------

export function cloneClock(clock: VersionVector | null | undefined): VersionVector {
  const out: VersionVector = {};
  if (!clock || typeof clock !== 'object') return out;
  for (const [deviceId, counter] of Object.entries(clock)) {
    if (typeof counter === 'number' && Number.isFinite(counter) && counter > 0) {
      out[deviceId] = Math.floor(counter);
    }
  }
  return out;
}

/** Compare two version vectors: 'after' means a dominates b (strictly newer). */
export function compareClocks(a: VersionVector | null | undefined, b: VersionVector | null | undefined): ClockRelation {
  const ca = a ?? {};
  const cb = b ?? {};
  const keys = new Set([...Object.keys(ca), ...Object.keys(cb)]);
  let aGreater = false;
  let bGreater = false;
  for (const key of keys) {
    const av = ca[key] ?? 0;
    const bv = cb[key] ?? 0;
    if (av > bv) aGreater = true;
    else if (bv > av) bGreater = true;
  }
  if (!aGreater && !bGreater) return 'equal';
  if (aGreater && !bGreater) return 'after';
  if (bGreater && !aGreater) return 'before';
  return 'concurrent';
}

/** True when a dominates or equals b (every entry of a is >= b). */
export function dominates(a: VersionVector | null | undefined, b: VersionVector | null | undefined): boolean {
  const rel = compareClocks(a, b);
  return rel === 'after' || rel === 'equal';
}

/** Pointwise maximum of two vectors. */
export function mergeClocks(a: VersionVector | null | undefined, b: VersionVector | null | undefined): VersionVector {
  const out = cloneClock(a);
  if (b) {
    for (const [deviceId, counter] of Object.entries(b)) {
      if (typeof counter === 'number' && Number.isFinite(counter) && counter > 0) {
        out[deviceId] = Math.max(out[deviceId] ?? 0, Math.floor(counter));
      }
    }
  }
  return out;
}

/** Increment a device's counter (by `amount`, default 1) on a cloned vector. */
export function bumpClock(clock: VersionVector | null | undefined, deviceId: string, amount = 1): VersionVector {
  const out = cloneClock(clock);
  out[deviceId] = (out[deviceId] ?? 0) + Math.max(1, Math.floor(amount));
  return out;
}

export function incrementClock(clock: VersionVector | null | undefined, deviceId: string): VersionVector {
  return bumpClock(clock, deviceId, 1);
}

/** Next clock for a local write: clone the local vector and bump our entry. */
export function computeNextClock(local: VersionVector, deviceId: string): VersionVector {
  return bumpClock(local, deviceId, 1);
}

/** Set a device's counter to at least `counter` (used with a global local counter). */
export function setClockCounter(clock: VersionVector | null | undefined, deviceId: string, counter: number): VersionVector {
  const out = cloneClock(clock);
  out[deviceId] = Math.max(out[deviceId] ?? 0, Math.floor(counter));
  return out;
}

export function parseClock(raw: string | null | undefined): VersionVector {
  if (!raw) return {};
  try {
    return cloneClock(JSON.parse(raw) as VersionVector);
  } catch {
    return {};
  }
}

/** Canonical JSON (keys sorted) so clocks can be compared byte-for-byte. */
export function serializeClock(clock: VersionVector | null | undefined): string {
  const clean = cloneClock(clock);
  const out: VersionVector = {};
  for (const key of Object.keys(clean).sort()) out[key] = clean[key];
  return JSON.stringify(out);
}

// ---------------------------------------------------------------------------
// Record helpers
// ---------------------------------------------------------------------------

export function syncRecordId(collection: string, recordId: string): string {
  return `${collection}:${recordId}`;
}

export function recordKey(record: Pick<SyncRecord, 'collection' | 'recordId'>): string {
  return `${record.collection}:${record.recordId}`;
}

function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function sortRecords(records: SyncRecord[]): SyncRecord[] {
  return [...records].sort(
    (a, b) =>
      cmpStr(a.collection, b.collection) ||
      cmpStr(a.recordId, b.recordId) ||
      cmpStr(a.id, b.id) ||
      a.updatedAt - b.updatedAt,
  );
}

function latestDeviceEntry(clock: VersionVector | null | undefined): { deviceId: string; counter: number } {
  let bestDevice = '';
  let bestCounter = 0;
  for (const [deviceId, counter] of Object.entries(clock ?? {})) {
    if (counter > bestCounter || (counter === bestCounter && cmpStr(deviceId, bestDevice) > 0)) {
      bestDevice = deviceId;
      bestCounter = counter;
    }
  }
  return { deviceId: bestDevice, counter: bestCounter };
}

/**
 * Deterministic last-writer-wins comparison. Positive means `a` wins.
 * Primary key is updatedAt; ties break lexicographically on the latest writer's
 * `deviceId:counter`, then on structural fields so argument order never matters.
 */
function compareWinner(a: SyncRecord, b: SyncRecord): number {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt - b.updatedAt;
  const ad = latestDeviceEntry(a.clock);
  const bd = latestDeviceEntry(b.clock);
  const ak = `${ad.deviceId}:${ad.counter}`;
  const bk = `${bd.deviceId}:${bd.counter}`;
  if (ak !== bk) return cmpStr(ak, bk);
  if (a.deleted !== b.deleted) return a.deleted ? 1 : -1;
  if (a.version !== b.version) return a.version - b.version;
  if (a.ciphertext !== b.ciphertext) return cmpStr(a.ciphertext, b.ciphertext);
  if (a.id !== b.id) return cmpStr(a.id, b.id);
  return 0;
}

function conflictCopy(loser: SyncRecord): SyncRecord {
  const latest = latestDeviceEntry(loser.clock);
  const suffix = `-conflict-${latest.deviceId}-${latest.counter}`;
  const recordId = loser.recordId.endsWith(suffix) ? loser.recordId : `${loser.recordId}${suffix}`;
  return { ...loser, id: syncRecordId(loser.collection, recordId), recordId, clock: cloneClock(loser.clock) };
}

function mergeSameKey(a: SyncRecord, b: SyncRecord): { primary: SyncRecord; extras: SyncRecord[] } {
  const rel = compareClocks(a.clock, b.clock);
  if (rel === 'after' || rel === 'before') {
    const [winner, loser] = rel === 'after' ? [a, b] : [b, a];
    // A dominating password from another device must not silently drop the
    // dominated password: insertion order would otherwise decide whether the
    // loser survives (e.g. two local rows for one key collapse before the
    // remote row ever conflicts). Same-device supersession stays silent.
    if (winner.collection === 'passwords' && !winner.deleted && !loser.deleted) {
      const wLatest = latestDeviceEntry(winner.clock);
      const lLatest = latestDeviceEntry(loser.clock);
      if (wLatest.deviceId !== lLatest.deviceId) {
        return { primary: winner, extras: [conflictCopy(loser)] };
      }
    }
    return { primary: winner, extras: [] };
  }
  if (rel === 'equal') return { primary: compareWinner(a, b) >= 0 ? a : b, extras: [] };

  // Concurrent writes.
  if (a.collection === 'passwords' && !a.deleted && !b.deleted) {
    // Never silently drop either password: keep the deterministic winner under
    // the original recordId and preserve the loser as a conflict copy.
    const aWins = compareWinner(a, b) >= 0;
    const winner = aWins ? a : b;
    const loser = aWins ? b : a;
    return { primary: winner, extras: [conflictCopy(loser)] };
  }
  return { primary: compareWinner(a, b) >= 0 ? a : b, extras: [] };
}

/**
 * Deterministic merge of local and remote record sets.
 * - Version-vector dominance keeps the dominating record.
 * - Concurrent password edits keep both (winner + conflict copy).
 * - Concurrent edits elsewhere resolve last-write-wins by (updatedAt, deviceId).
 * - Deleted records (tombstones) are never dropped here.
 */
export function mergeBundles(local: SyncRecord[], remote: SyncRecord[]): SyncRecord[] {
  // Group first, then reduce each key: folding in insertion order would let
  // an intra-bundle duplicate collapse before a cross-bundle conflict is
  // seen, making the result depend on argument order.
  const groups = new Map<string, SyncRecord[]>();
  for (const r of [...local, ...remote]) {
    const key = recordKey(r);
    const group = groups.get(key);
    if (group) group.push(r);
    else groups.set(key, [r]);
  }
  const out: SyncRecord[] = [];
  // Conflict copies already present as their own keys (from a previous
  // merge result) must not be re-emitted when their source key re-conflicts.
  const existingConflicts = new Set(
    [...groups.keys()].filter((key) => key.includes('-conflict-')),
  );
  for (const group of groups.values()) {
    // Pick the deterministic winner first: clock dominance wins outright;
    // equal or concurrent clocks fall back to the last-writer-wins tie-break.
    // Every other non-deleted password that is not the winner and does not
    // come from the winner's device is preserved as a conflict copy.
    // Same-device supersession stays silent.
    const winner = group.reduce((best, r) => {
      const rel = compareClocks(r.clock, best.clock);
      if (rel === 'after') return r;
      if (rel === 'before') return best;
      return compareWinner(r, best) > 0 ? r : best;
    }, group[0]!);
    out.push(winner);
    if (winner.collection === 'passwords' && !winner.deleted) {
      const wLatest = latestDeviceEntry(winner.clock);
      for (const r of group) {
        if (r === winner || r.deleted) continue;
        // Any non-winner password from a different device is preserved, even
        // if a third record dominates both: dropping it here would make the
        // result depend on merge grouping (associativity). Records already
        // carrying a conflict suffix are already preserved — re-copying them
        // would duplicate the row.
        if (r.recordId.includes('-conflict-')) continue;
        if (latestDeviceEntry(r.clock).deviceId !== wLatest.deviceId) {
          const copy = conflictCopy(r);
          // An identical conflict copy may already exist as its own key
          // (re-merge of a previous merge result): do not emit it twice.
          if (!existingConflicts.has(recordKey(copy))) {
            out.push(copy);
          }
        }
      }
    }
  }
  return sortRecords(out);
}

/**
 * Remove tombstone records whose deletion timestamp is older than the retention
 * window. Only call this explicitly: normal merges always keep tombstones.
 */
export function pruneTombstones(records: SyncRecord[], now: number, retentionMs: number = TOMBSTONE_RETENTION_MS): SyncRecord[] {
  const cutoff = now - retentionMs;
  return records.filter((r) => !(r.deleted && r.updatedAt < cutoff));
}

function recordFieldsEqual(a: SyncRecord, b: SyncRecord): boolean {
  return (
    a.id === b.id &&
    a.collection === b.collection &&
    a.recordId === b.recordId &&
    a.version === b.version &&
    a.updatedAt === b.updatedAt &&
    a.deleted === b.deleted &&
    a.ciphertext === b.ciphertext &&
    serializeClock(a.clock) === serializeClock(b.clock)
  );
}

function recordsEquivalent(a: SyncRecord[], b: SyncRecord[]): boolean {
  if (a.length !== b.length) return false;
  const map = new Map<string, SyncRecord>();
  for (const r of a) map.set(recordKey(r), r);
  if (map.size !== b.length) return false;
  for (const r of b) {
    const other = map.get(recordKey(r));
    if (!other || !recordFieldsEqual(other, r)) return false;
  }
  return true;
}

/**
 * Merge a decoded remote bundle into local records.
 * Tombstone summaries without a matching record in the bundle are promoted to
 * deleted SyncRecords so deletions still dominate older local live records.
 */
export function mergeBundleIntoLocal(
  localRecords: SyncRecord[],
  bundle: RemoteBundle,
  _deviceId: string,
): { merged: SyncRecord[]; changed: boolean } {
  const remoteRecords: SyncRecord[] = [...bundle.records];
  const presentKeys = new Set(bundle.records.map((r) => recordKey(r)));
  for (const tombstone of bundle.tombstones ?? []) {
    const key = recordKey(tombstone);
    if (presentKeys.has(key)) continue;
    remoteRecords.push({
      id: key,
      collection: tombstone.collection,
      recordId: tombstone.recordId,
      version: 0,
      updatedAt: tombstone.deletedAt,
      deleted: true,
      clock: cloneClock(tombstone.clock),
      ciphertext: '',
    });
  }
  const merged = mergeBundles(localRecords, remoteRecords);
  return { merged, changed: !recordsEquivalent(localRecords, merged) };
}

// ---------------------------------------------------------------------------
// Envelope encoding / validation
// ---------------------------------------------------------------------------

export function tombstonesFromRecords(records: SyncRecord[]): Tombstone[] {
  return records
    .filter((r) => r.deleted)
    .map((r) => ({ collection: r.collection, recordId: r.recordId, clock: cloneClock(r.clock), deletedAt: r.updatedAt }));
}

export function filterByCollection(records: SyncRecord[], collection: CollectionName): SyncRecord[] {
  return records.filter((r) => r.collection === collection);
}

export function encodeBundle(bundle: RemoteBundle): string {
  return JSON.stringify(bundle);
}

function asObject(value: unknown, what: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`Invalid bundle: ${what} must be an object`);
  return value as Record<string, unknown>;
}

function validateCollection(value: unknown, what: string): CollectionName {
  if (typeof value !== 'string' || !COLLECTION_SET.has(value)) throw new Error(`Invalid bundle: unknown collection in ${what}`);
  return value as CollectionName;
}

function validateClock(value: unknown, what: string): VersionVector {
  const obj = asObject(value, what);
  const clock: VersionVector = {};
  for (const [deviceId, counter] of Object.entries(obj)) {
    if (typeof counter !== 'number' || !Number.isFinite(counter) || counter < 0) {
      throw new Error(`Invalid bundle: bad clock counter in ${what}`);
    }
    clock[deviceId] = Math.floor(counter);
  }
  return clock;
}

function validateRecord(value: unknown, index: number): SyncRecord {
  const raw = asObject(value, `records[${index}]`);
  const what = `records[${index}]`;
  const collection = validateCollection(raw.collection, what);
  if (typeof raw.recordId !== 'string' || !raw.recordId) throw new Error(`Invalid bundle: missing recordId in ${what}`);
  if (typeof raw.id !== 'string' || !raw.id) throw new Error(`Invalid bundle: missing id in ${what}`);
  if (typeof raw.version !== 'number' || !Number.isFinite(raw.version) || raw.version < 0) {
    throw new Error(`Invalid bundle: bad version in ${what}`);
  }
  if (typeof raw.updatedAt !== 'number' || !Number.isFinite(raw.updatedAt)) {
    throw new Error(`Invalid bundle: bad updatedAt in ${what}`);
  }
  if (typeof raw.deleted !== 'boolean') throw new Error(`Invalid bundle: bad deleted flag in ${what}`);
  if (typeof raw.ciphertext !== 'string') throw new Error(`Invalid bundle: bad ciphertext in ${what}`);
  return {
    id: raw.id,
    collection,
    recordId: raw.recordId,
    version: raw.version,
    updatedAt: raw.updatedAt,
    deleted: raw.deleted,
    clock: validateClock(raw.clock, what),
    ciphertext: raw.ciphertext,
  };
}

function validateTombstone(value: unknown, index: number): Tombstone {
  const raw = asObject(value, `tombstones[${index}]`);
  const what = `tombstones[${index}]`;
  const collection = validateCollection(raw.collection, what);
  if (typeof raw.recordId !== 'string' || !raw.recordId) throw new Error(`Invalid bundle: missing recordId in ${what}`);
  if (typeof raw.deletedAt !== 'number' || !Number.isFinite(raw.deletedAt)) {
    throw new Error(`Invalid bundle: bad deletedAt in ${what}`);
  }
  return { collection, recordId: raw.recordId, clock: validateClock(raw.clock, what), deletedAt: raw.deletedAt };
}

export function decodeBundle(json: string): RemoteBundle {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error('Invalid bundle: malformed JSON');
  }
  const raw = asObject(parsed, 'bundle');
  if (raw.schemaVersion !== BUNDLE_SCHEMA_VERSION) throw new Error('Invalid bundle: unsupported schemaVersion');
  if (typeof raw.deviceId !== 'string' || !raw.deviceId) throw new Error('Invalid bundle: missing deviceId');
  const deviceName = typeof raw.deviceName === 'string' ? raw.deviceName : '';
  if (typeof raw.generatedAt !== 'number' || !Number.isFinite(raw.generatedAt)) {
    throw new Error('Invalid bundle: missing generatedAt');
  }
  if (!Array.isArray(raw.records)) throw new Error('Invalid bundle: records must be an array');
  const rawTombstones = raw.tombstones === undefined ? [] : raw.tombstones;
  if (!Array.isArray(rawTombstones)) throw new Error('Invalid bundle: tombstones must be an array');
  return {
    schemaVersion: BUNDLE_SCHEMA_VERSION,
    deviceId: raw.deviceId,
    deviceName,
    generatedAt: raw.generatedAt,
    records: raw.records.map(validateRecord),
    tombstones: rawTombstones.map(validateTombstone),
  };
}

// ---------------------------------------------------------------------------
// Bridge helpers for SQLite-backed vault rows
// ---------------------------------------------------------------------------

export interface VaultRecordRow {
  id: string;
  collection: string;
  recordId: string;
  ciphertext: string;
  version: number;
  deleted: boolean;
  updatedAt: number;
  /** JSON-encoded version vector */
  clock: string;
}

export function pendingChangesFromRows(rows: VaultRecordRow[]): SyncRecord[] {
  return rows.map((row) => ({
    id: row.id || syncRecordId(row.collection, row.recordId),
    collection: row.collection as CollectionName,
    recordId: row.recordId,
    version: row.version,
    updatedAt: row.updatedAt,
    deleted: row.deleted,
    clock: parseClock(row.clock),
    ciphertext: row.ciphertext,
  }));
}
