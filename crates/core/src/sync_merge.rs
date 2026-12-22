//! Sync bundle merge ported from `packages/sync-core/src/index.ts`.
//! Deterministic: version-vector dominance wins; concurrent password edits
//! keep both (winner + conflict copy); elsewhere last-write-wins by
//! (updatedAt, latest deviceId:counter, structural fields). Deleted
//! records are never dropped by a merge; `prune_tombstones` is explicit.

use crate::sync_clock::{compare_clocks, clone_clock, ClockRelation, VersionVector};
use std::collections::HashMap;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SyncRecord {
    pub id: String,
    pub collection: String,
    pub record_id: String,
    pub version: i64,
    pub updated_at: i64,
    pub deleted: bool,
    pub clock: VersionVector,
    pub ciphertext: String,
}

pub const TOMBSTONE_RETENTION_MS: i64 = 30 * 24 * 60 * 60 * 1000;

pub fn sync_record_id(collection: &str, record_id: &str) -> String {
    format!("{collection}:{record_id}")
}

pub fn record_key(record: &SyncRecord) -> String {
    sync_record_id(&record.collection, &record.record_id)
}

/// Port of `sortRecords`: by collection, recordId, id, then updatedAt.
pub fn sort_records(mut records: Vec<SyncRecord>) -> Vec<SyncRecord> {
    records.sort_by(|a, b| {
        a.collection.cmp(&b.collection)
            .then(a.record_id.cmp(&b.record_id))
            .then(a.id.cmp(&b.id))
            .then(a.updated_at.cmp(&b.updated_at))
    });
    records
}

fn latest_device_entry(clock: &VersionVector) -> (String, i64) {
    let mut best_device = String::new();
    let mut best_counter: i64 = 0;
    for (device_id, counter) in clock {
        if *counter > best_counter || (*counter == best_counter && device_id > &best_device) {
            best_device = device_id.clone();
            best_counter = *counter;
        }
    }
    (best_device, best_counter)
}

/// Port of `compareWinner`: positive means `a` wins.
fn compare_winner(a: &SyncRecord, b: &SyncRecord) -> i64 {
    if a.updated_at != b.updated_at { return a.updated_at - b.updated_at; }
    let (ad, ac) = latest_device_entry(&a.clock);
    let (bd, bc) = latest_device_entry(&b.clock);
    let ak = format!("{ad}:{ac}");
    let bk = format!("{bd}:{bc}");
    if ak != bk { return cmp_sign(&ak, &bk); }
    if a.deleted != b.deleted { return if a.deleted { 1 } else { -1 }; }
    if a.version != b.version { return a.version - b.version; }
    if a.ciphertext != b.ciphertext { return cmp_sign(&a.ciphertext, &b.ciphertext); }
    if a.id != b.id { return cmp_sign(&a.id, &b.id); }
    0
}

fn cmp_sign(a: &str, b: &str) -> i64 {
    if a < b { -1 } else if a > b { 1 } else { 0 }
}

fn conflict_copy(loser: &SyncRecord) -> SyncRecord {
    let (device_id, counter) = latest_device_entry(&loser.clock);
    let suffix = format!("-conflict-{device_id}-{counter}");
    let record_id = if loser.record_id.ends_with(&suffix) {
        loser.record_id.clone()
    } else {
        format!("{}{suffix}", loser.record_id)
    };
    SyncRecord {
        id: sync_record_id(&loser.collection, &record_id),
        record_id,
        clock: clone_clock(&loser.clock),
        ..loser.clone()
    }
}

fn merge_same_key(a: &SyncRecord, b: &SyncRecord) -> (SyncRecord, Vec<SyncRecord>) {
    match compare_clocks(&a.clock, &b.clock) {
        ClockRelation::After => (a.clone(), vec![]),
        ClockRelation::Before => (b.clone(), vec![]),
        ClockRelation::Equal => (if compare_winner(a, b) >= 0 { a.clone() } else { b.clone() }, vec![]),
        ClockRelation::Concurrent => {
            if a.collection == "passwords" && !a.deleted && !b.deleted {
                let a_wins = compare_winner(a, b) >= 0;
                let (winner, loser) = if a_wins { (a, b) } else { (b, a) };
                return (winner.clone(), vec![conflict_copy(loser)]);
            }
            (if compare_winner(a, b) >= 0 { a.clone() } else { b.clone() }, vec![])
        }
    }
}

/// Port of `mergeBundles`. Conflict extras re-enter the merge at depth+1
/// (capped at 16), exactly like the TS implementation.
pub fn merge_bundles(local: &[SyncRecord], remote: &[SyncRecord]) -> Vec<SyncRecord> {
    let mut map: HashMap<String, SyncRecord> = HashMap::new();
    fn add(map: &mut HashMap<String, SyncRecord>, record: SyncRecord, depth: usize) {
        let key = record_key(&record);
        let Some(existing) = map.get(&key).cloned() else {
            map.insert(key, record);
            return;
        };
        let (primary, extras) = merge_same_key(&existing, &record);
        map.insert(key, primary);
        if depth < 16 {
            for extra in extras { add(map, extra, depth + 1); }
        }
    }
    for r in local { add(&mut map, r.clone(), 0); }
    for r in remote { add(&mut map, r.clone(), 0); }
    sort_records(map.into_values().collect())
}

/// Port of `pruneTombstones`: only deleted records older than the cutoff
/// are removed; live records are always kept.
pub fn prune_tombstones(records: &[SyncRecord], now: i64, retention_ms: i64) -> Vec<SyncRecord> {
    let cutoff = now - retention_ms;
    records.iter().filter(|r| !(r.deleted && r.updated_at < cutoff)).cloned().collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rec(collection: &str, id: &str, updated_at: i64, deleted: bool, clock: &[(&str, i64)]) -> SyncRecord {
        SyncRecord {
            id: sync_record_id(collection, id),
            collection: collection.into(),
            record_id: id.into(),
            version: 1,
            updated_at,
            deleted,
            clock: clock.iter().map(|(k, v)| (k.to_string(), *v)).collect(),
            ciphertext: format!("ct-{id}"),
        }
    }

    #[test]
    fn dominating_clock_wins() {
        let local = vec![rec("bookmarks", "b1", 10, false, &[("a", 2)])];
        let remote = vec![rec("bookmarks", "b1", 99, false, &[("a", 1)])];
        let merged = merge_bundles(&local, &remote);
        assert_eq!(merged.len(), 1);
        assert_eq!(merged[0].updated_at, 10); // dominates despite older timestamp
    }

    #[test]
    fn concurrent_passwords_keep_both() {
        let local = vec![rec("passwords", "p1", 10, false, &[("a", 1)])];
        let remote = vec![rec("passwords", "p1", 20, false, &[("b", 1)])];
        let merged = merge_bundles(&local, &remote);
        assert_eq!(merged.len(), 2);
        assert!(merged.iter().any(|r| r.record_id == "p1"));
        assert!(merged.iter().any(|r| r.record_id.starts_with("p1-conflict-")));
    }

    #[test]
    fn concurrent_non_passwords_last_write_wins() {
        let local = vec![rec("bookmarks", "b1", 10, false, &[("a", 1)])];
        let remote = vec![rec("bookmarks", "b1", 20, false, &[("b", 1)])];
        let merged = merge_bundles(&local, &remote);
        assert_eq!(merged.len(), 1);
        assert_eq!(merged[0].updated_at, 20);
    }

    #[test]
    fn prune_only_old_tombstones() {
        let records = vec![
            rec("bookmarks", "old", 100, true, &[("a", 1)]),
            rec("bookmarks", "fresh", 1000, true, &[("a", 1)]),
            rec("bookmarks", "live", 100, false, &[("a", 1)]),
        ];
        let kept = prune_tombstones(&records, 2000, 1000);
        assert_eq!(kept.len(), 2);
        assert!(kept.iter().all(|r| r.record_id != "old"));
    }

    #[test]
    fn equal_clocks_break_tie_by_updated_at() {
        let local = vec![rec("bookmarks", "b1", 10, false, &[("a", 1)])];
        let remote = vec![rec("bookmarks", "b1", 20, false, &[("a", 1)])];
        assert_eq!(merge_bundles(&local, &remote)[0].updated_at, 20);
    }
}
