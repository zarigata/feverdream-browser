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

/// Port of `mergeBundles`. Groups records by key first, then reduces each
/// group: folding in insertion order would let an intra-bundle duplicate
/// collapse before a cross-bundle conflict is seen, making the result
/// depend on argument order (see TS fix).
pub fn merge_bundles(local: &[SyncRecord], remote: &[SyncRecord]) -> Vec<SyncRecord> {
    let mut groups: HashMap<String, Vec<SyncRecord>> = HashMap::new();
    for r in local.iter().chain(remote.iter()) {
        groups.entry(record_key(r)).or_default().push(r.clone());
    }
    // Conflict copies already present as their own keys must not be
    // re-emitted when their source key re-conflicts.
    let existing_conflicts: std::collections::HashSet<String> = groups
        .keys()
        .filter(|key| key.contains("-conflict-"))
        .cloned()
        .collect();
    // Index existing conflict copies by key → serialized clocks so the
    // re-merge guard below is O(1), not a full scan of all records per loser.
    let mut existing_conflict_clocks: HashMap<String, std::collections::HashSet<String>> = HashMap::new();
    for group in groups.values() {
        for r in group {
            if r.record_id.contains("-conflict-") {
                existing_conflict_clocks.entry(record_key(r)).or_default()
                    .insert(crate::sync_clock::serialize_clock(&r.clock));
            }
        }
    }
    let mut out: Vec<SyncRecord> = Vec::new();
    for group in groups.into_values() {
        // Clock dominance wins outright; equal/concurrent clocks fall back
        // to the last-writer-wins tie-break. A pairwise reduce is
        // order-dependent when every pair is concurrent (seed 241), so use
        // a record dominating ALL others, else the compare_winner maximum.
        let dominant = group.iter().find(|r| {
            group.iter().all(|other| *other == **r || compare_clocks(&r.clock, &other.clock) == ClockRelation::After)
        });
        let winner = match dominant {
            Some(r) => r.clone(),
            None => group.iter().fold(group[0].clone(), |best, r| {
                if compare_winner(r, &best) > 0 { r.clone() } else { best }
            }),
        };
        out.push(winner.clone());
        if winner.collection == "passwords" && !winner.deleted {
            let w_latest = latest_device_entry(&winner.clock);
            // Distinct losers can map to the same conflict suffix when
            // their latest device/counter coincide; process candidates in
            // compare_winner order and disambiguate colliding keys.
            let mut losers: Vec<&SyncRecord> = group.iter().filter(|r| {
                *r != &winner && !r.deleted && !r.record_id.contains("-conflict-")
                    && !matches!(compare_clocks(&r.clock, &winner.clock), ClockRelation::Before)
                    && latest_device_entry(&r.clock).0 != w_latest.0
            }).collect();
            losers.sort_by(|x, y| compare_winner(y, x).cmp(&0));
            let mut used: std::collections::HashSet<String> = existing_conflicts.clone();
            for r in losers {
                // Existing conflict copy with the same clock as its loser
                // (re-merge) must not be re-emitted.
                let first = conflict_copy(r);
                if existing_conflict_clocks.get(&record_key(&first)).is_some_and(|clocks| clocks.contains(&crate::sync_clock::serialize_clock(&r.clock))) {
                    continue;
                }
                let mut copy = first;
                let mut n = 1;
                while used.contains(&record_key(&copy)) {
                    let base: String = copy.record_id.split('~').next().unwrap_or(&copy.record_id).to_string();
                    copy.record_id = format!("{base}~{n}");
                    copy.id = sync_record_id(&copy.collection, &copy.record_id);
                    n += 1;
                }
                used.insert(record_key(&copy));
                out.push(copy);
            }
        }
    }
    sort_records(out)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Tombstone {
    pub collection: String,
    pub record_id: String,
    pub clock: VersionVector,
    pub deleted_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RemoteBundle {
    pub schema_version: u32,
    pub device_id: String,
    pub device_name: String,
    pub generated_at: i64,
    pub records: Vec<SyncRecord>,
    pub tombstones: Vec<Tombstone>,
}

pub const BUNDLE_SCHEMA_VERSION: u32 = 1;

fn record_fields_equal(a: &SyncRecord, b: &SyncRecord) -> bool {
    a.id == b.id && a.collection == b.collection && a.record_id == b.record_id
        && a.version == b.version && a.updated_at == b.updated_at
        && a.deleted == b.deleted && a.ciphertext == b.ciphertext
        && crate::sync_clock::serialize_clock(&a.clock) == crate::sync_clock::serialize_clock(&b.clock)
}

/// Port of `recordsEquivalent`: same key set, field-equal records.
pub fn records_equivalent(a: &[SyncRecord], b: &[SyncRecord]) -> bool {
    if a.len() != b.len() { return false; }
    let mut map: HashMap<String, &SyncRecord> = HashMap::new();
    for r in a { map.insert(record_key(r), r); }
    if map.len() != b.len() { return false; }
    b.iter().all(|r| map.get(&record_key(r)).is_some_and(|other| record_fields_equal(other, r)))
}

/// Port of `mergeBundleIntoLocal`: tombstone summaries without a matching
/// record are promoted to deleted records, then merged.
pub fn merge_bundle_into_local(local: &[SyncRecord], bundle: &RemoteBundle) -> (Vec<SyncRecord>, bool) {
    let mut remote: Vec<SyncRecord> = bundle.records.clone();
    let present: std::collections::HashSet<String> =
        bundle.records.iter().map(record_key).collect();
    for tombstone in &bundle.tombstones {
        let key = sync_record_id(&tombstone.collection, &tombstone.record_id);
        if present.contains(&key) { continue; }
        remote.push(SyncRecord {
            id: key,
            collection: tombstone.collection.clone(),
            record_id: tombstone.record_id.clone(),
            version: 0,
            updated_at: tombstone.deleted_at,
            deleted: true,
            clock: clone_clock(&tombstone.clock),
            ciphertext: String::new(),
        });
    }
    let merged = merge_bundles(local, &remote);
    let changed = !records_equivalent(local, &merged);
    (merged, changed)
}

/// Port of `tombstonesFromRecords`.
pub fn tombstones_from_records(records: &[SyncRecord]) -> Vec<Tombstone> {
    records.iter().filter(|r| r.deleted).map(|r| Tombstone {
        collection: r.collection.clone(),
        record_id: r.record_id.clone(),
        clock: clone_clock(&r.clock),
        deleted_at: r.updated_at,
    }).collect()
}

/// Port of `filterByCollection`.
pub fn filter_by_collection<'a>(records: &'a [SyncRecord], collection: &str) -> Vec<&'a SyncRecord> {
    records.iter().filter(|r| r.collection == collection).collect()
}

/// Port of `pendingChangesFromRows`: row -> SyncRecord, with id fallback
/// and JSON clock parsing (malformed clocks become empty).
pub fn pending_changes_from_rows(rows: &[VaultRecordRow]) -> Vec<SyncRecord> {
    rows.iter().map(|row| SyncRecord {
        id: if row.id.is_empty() { sync_record_id(&row.collection, &row.record_id) } else { row.id.clone() },
        collection: row.collection.clone(),
        record_id: row.record_id.clone(),
        version: row.version,
        updated_at: row.updated_at,
        deleted: row.deleted,
        clock: parse_clock_json(&row.clock),
        ciphertext: row.ciphertext.clone(),
    }).collect()
}

#[derive(Debug, Clone)]
pub struct VaultRecordRow {
    pub id: String,
    pub collection: String,
    pub record_id: String,
    pub ciphertext: String,
    pub version: i64,
    pub deleted: bool,
    pub updated_at: i64,
    pub clock: String,
}

pub const COLLECTIONS: &[&str] = &["bookmarks", "passwords", "settings", "history", "openTabs", "mods"];

/// Port of `decodeBundle` validation, operating on already-parsed JSON
/// values (JSON parsing itself stays in the host layer). Returns an error
/// string prefixed with `Invalid bundle:` on the first bad field, in the
/// same order the TS validator checks fields.
pub fn validate_bundle_value(v: &serde_json::Value) -> Result<RemoteBundle, String> {
    let err = |what: &str| format!("Invalid bundle: {what}");
    let raw = v.as_object().ok_or_else(|| err("bundle must be an object"))?;
    if raw.get("schemaVersion").and_then(serde_json::Value::as_u64) != Some(BUNDLE_SCHEMA_VERSION as u64) {
        return Err(err("unsupported schemaVersion"));
    }
    let device_id = raw.get("deviceId").and_then(serde_json::Value::as_str)
        .filter(|s| !s.is_empty()).ok_or_else(|| err("missing deviceId"))?.to_string();
    let device_name = raw.get("deviceName").and_then(serde_json::Value::as_str).unwrap_or("").to_string();
    let generated_at = raw.get("generatedAt").and_then(serde_json::Value::as_i64)
        .ok_or_else(|| err("missing generatedAt"))?;
    let records_raw = raw.get("records").and_then(serde_json::Value::as_array)
        .ok_or_else(|| err("records must be an array"))?;
    let mut records = Vec::new();
    for (i, r) in records_raw.iter().enumerate() {
        records.push(validate_record_value(r, i)?);
    }
    let tombstones_raw = match raw.get("tombstones") {
        None => Vec::new(),
        Some(serde_json::Value::Array(arr)) => arr.clone(),
        Some(_) => return Err(err("tombstones must be an array")),
    };
    let mut tombstones = Vec::new();
    for (i, t) in tombstones_raw.iter().enumerate() {
        tombstones.push(validate_tombstone_value(t, i)?);
    }
    Ok(RemoteBundle { schema_version: BUNDLE_SCHEMA_VERSION, device_id, device_name, generated_at, records, tombstones })
}

fn validate_collection(v: Option<&serde_json::Value>, what: &str) -> Result<String, String> {
    v.and_then(serde_json::Value::as_str).filter(|s| COLLECTIONS.contains(&s))
        .map(|s| s.to_string())
        .ok_or_else(|| format!("Invalid bundle: unknown collection in {what}"))
}

fn validate_clock_value(v: &serde_json::Value, what: &str) -> Result<VersionVector, String> {
    let obj = v.as_object().ok_or_else(|| format!("Invalid bundle: {} must be an object", what))?;
    let mut clock = VersionVector::new();
    for (device_id, counter) in obj {
        let n = counter.as_i64().ok_or_else(|| format!("Invalid bundle: bad clock counter in {what}"))?;
        if n < 0 { return Err(format!("Invalid bundle: bad clock counter in {what}")); }
        clock.insert(device_id.clone(), n);
    }
    Ok(clock)
}

fn validate_record_value(v: &serde_json::Value, index: usize) -> Result<SyncRecord, String> {
    let what = format!("records[{index}]");
    let raw = v.as_object().ok_or_else(|| format!("Invalid bundle: {what} must be an object"))?;
    let collection = validate_collection(raw.get("collection"), &what)?;
    let record_id = raw.get("recordId").and_then(serde_json::Value::as_str)
        .filter(|s| !s.is_empty()).ok_or_else(|| format!("Invalid bundle: missing recordId in {what}"))?;
    let id = raw.get("id").and_then(serde_json::Value::as_str)
        .filter(|s| !s.is_empty()).ok_or_else(|| format!("Invalid bundle: missing id in {what}"))?;
    let version = raw.get("version").and_then(serde_json::Value::as_i64)
        .filter(|n| *n >= 0).ok_or_else(|| format!("Invalid bundle: bad version in {what}"))?;
    let updated_at = raw.get("updatedAt").and_then(serde_json::Value::as_i64)
        .ok_or_else(|| format!("Invalid bundle: bad updatedAt in {what}"))?;
    let deleted = raw.get("deleted").and_then(serde_json::Value::as_bool)
        .ok_or_else(|| format!("Invalid bundle: bad deleted flag in {what}"))?;
    let ciphertext = raw.get("ciphertext").and_then(serde_json::Value::as_str)
        .ok_or_else(|| format!("Invalid bundle: bad ciphertext in {what}"))?;
    let clock = validate_clock_value(raw.get("clock").unwrap_or(&serde_json::Value::Null), &what)?;
    Ok(SyncRecord { id: id.to_string(), collection, record_id: record_id.to_string(), version, updated_at, deleted, clock, ciphertext: ciphertext.to_string() })
}

fn validate_tombstone_value(v: &serde_json::Value, index: usize) -> Result<Tombstone, String> {
    let what = format!("tombstones[{index}]");
    let raw = v.as_object().ok_or_else(|| format!("Invalid bundle: {what} must be an object"))?;
    let collection = validate_collection(raw.get("collection"), &what)?;
    let record_id = raw.get("recordId").and_then(serde_json::Value::as_str)
        .filter(|s| !s.is_empty()).ok_or_else(|| format!("Invalid bundle: missing recordId in {what}"))?;
    let deleted_at = raw.get("deletedAt").and_then(serde_json::Value::as_i64)
        .ok_or_else(|| format!("Invalid bundle: bad deletedAt in {what}"))?;
    let clock = validate_clock_value(raw.get("clock").unwrap_or(&serde_json::Value::Null), &what)?;
    Ok(Tombstone { collection, record_id: record_id.to_string(), clock, deleted_at })
}

fn parse_clock_json(raw: &str) -> VersionVector {
    if raw.is_empty() { return VersionVector::new(); }
    // Minimal flat-object JSON parser: {"dev":1,"other":2}. Anything
    // malformed yields an empty clock (matches TS parseClock catch path).
    let inner = raw.trim().strip_prefix('{').and_then(|s| s.strip_suffix('}')).unwrap_or("");
    let mut out = VersionVector::new();
    for part in inner.split(',') {
        let Some((k, v)) = part.split_once(':') else { return VersionVector::new() };
        let key = k.trim().trim_matches('"');
        let Ok(n) = v.trim().parse::<i64>() else { return VersionVector::new() };
        if n > 0 { out.insert(key.to_string(), n); }
    }
    out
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

    fn vv(pairs: &[(&str, i64)]) -> VersionVector {
        pairs.iter().map(|(k, v)| (k.to_string(), *v)).collect()
    }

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
    fn tombstone_summaries_become_deletions() {
        let local = vec![rec("bookmarks", "b1", 10, false, &[("a", 1)])];
        let bundle = RemoteBundle {
            schema_version: 1, device_id: "dev-b".into(), device_name: String::new(), generated_at: 20,
            records: vec![],
            tombstones: vec![Tombstone { collection: "bookmarks".into(), record_id: "b1".into(), clock: vv(&[("a", 2)]), deleted_at: 20 }],
        };
        let (merged, changed) = merge_bundle_into_local(&local, &bundle);
        assert!(changed);
        assert_eq!(merged.len(), 1);
        assert!(merged[0].deleted);
    }

    #[test]
    fn tombstones_and_filters() {
        let records = vec![rec("bookmarks", "b1", 10, true, &[("a", 1)]), rec("passwords", "p1", 10, false, &[("a", 1)])];
        let tombs = tombstones_from_records(&records);
        assert_eq!(tombs.len(), 1);
        assert_eq!(tombs[0].deleted_at, 10);
        assert_eq!(filter_by_collection(&records, "passwords").len(), 1);
    }

    #[test]
    fn pending_changes_from_rows_test() {
        let rows = vec![VaultRecordRow {
            id: String::new(), collection: "bookmarks".into(), record_id: "b1".into(),
            ciphertext: "ct".into(), version: 2, deleted: false, updated_at: 42, clock: r#"{"a":2}"#.into(),
        }];
        let pending = pending_changes_from_rows(&rows);
        assert_eq!(pending[0].id, "bookmarks:b1");
        assert_eq!(pending[0].clock.get("a"), Some(&2));
        assert!(pending_changes_from_rows(&[VaultRecordRow { clock: "{bad".into(), ..rows[0].clone() }])[0].clock.is_empty());
    }

    #[test]
    fn bundle_validation() {
        let good = serde_json::json!({
            "schemaVersion": 1, "deviceId": "dev-a", "deviceName": "A", "generatedAt": 5000,
            "records": [{ "id": "bookmarks:b1", "collection": "bookmarks", "recordId": "b1",
                          "version": 1, "updatedAt": 100, "deleted": false, "clock": {"a": 1}, "ciphertext": "ct" }],
            "tombstones": []
        });
        assert!(validate_bundle_value(&good).is_ok());

        let mut bad = good.clone();
        bad["schemaVersion"] = serde_json::json!(2);
        assert_eq!(validate_bundle_value(&bad).unwrap_err(), "Invalid bundle: unsupported schemaVersion");

        let mut bad = good.clone();
        bad["records"][0]["collection"] = serde_json::json!("unknown");
        assert!(validate_bundle_value(&bad).unwrap_err().contains("unknown collection"));

        let mut bad = good.clone();
        bad["records"][0]["clock"] = serde_json::json!({"a": -1});
        assert!(validate_bundle_value(&bad).unwrap_err().contains("bad clock counter"));

        let mut bad = good.clone();
        bad["records"][0]["deleted"] = serde_json::json!("yes");
        assert!(validate_bundle_value(&bad).unwrap_err().contains("bad deleted flag"));
    }

    #[test]
    fn equal_clocks_break_tie_by_updated_at() {
        let local = vec![rec("bookmarks", "b1", 10, false, &[("a", 1)])];
        let remote = vec![rec("bookmarks", "b1", 20, false, &[("a", 1)])];
        assert_eq!(merge_bundles(&local, &remote)[0].updated_at, 20);
    }

    #[test]
    fn concurrent_deleted_passwords_do_not_conflict_copy() {
        // Deleted concurrent passwords collapse to one winner (conflict
        // copies only for live/live password edits).
        let local = vec![rec("passwords", "p1", 10, true, &[("a", 1)])];
        let remote = vec![rec("passwords", "p1", 20, false, &[("b", 1)])];
        let merged = merge_bundles(&local, &remote);
        assert_eq!(merged.len(), 1);
        assert_eq!(merged[0].updated_at, 20); // later wins, no conflict copy
        let both_deleted = merge_bundles(
            &vec![rec("passwords", "p1", 10, true, &[("a", 1)])],
            &vec![rec("passwords", "p1", 20, true, &[("b", 1)])],
        );
        assert_eq!(both_deleted.len(), 1);
        assert!(both_deleted[0].deleted);
    }

    #[test]
    fn conflict_copy_remerge_is_stable() {
        let local = vec![rec("passwords", "p1", 10, false, &[("a", 1)])];
        let remote = vec![rec("passwords", "p1", 20, false, &[("b", 1)])];
        let merged = merge_bundles(&local, &remote);
        assert_eq!(merged.len(), 2);
        // Re-merging the same pair must not stack -conflict- suffixes.
        let again = merge_bundles(&merged, &merged);
        assert_eq!(again, merged);
        assert!(!again.iter().any(|r| r.record_id.contains("-conflict-a-1-conflict")));
    }

    #[test]
    fn superseded_original_is_not_conflict_copied() {
        // Group: original (a:1) superseded by A's edit (a:2), plus B's
        // concurrent edit (b:1). Winner = A's edit. The original is
        // dominated by the winner, so it must NOT be copied — only B's
        // concurrent edit becomes one conflict copy. Previously both the
        // original and B were copied, yielding two conflict copies.
        let group = vec![
            rec("passwords", "p1", 10, false, &[("a", 1)]),
            rec("passwords", "p1", 30, false, &[("a", 2)]),
            rec("passwords", "p1", 20, false, &[("b", 1)]),
        ];
        let merged = merge_bundles(&group, &[]);
        assert_eq!(merged.len(), 2);
        assert!(merged.iter().any(|r| r.record_id == "p1"));
        assert!(merged.iter().any(|r| r.record_id == "p1-conflict-b-1"));
        // Winner is A's later edit (updated_at 30).
        assert_eq!(merged.iter().find(|r| r.record_id == "p1").unwrap().updated_at, 30);
    }

    #[test]
    fn duplicate_key_commutativity_preserves_cross_device_loser() {
        // Two local rows for one key collapse internally before the remote
        // row arrives; the cross-device loser must still be preserved as a
        // conflict copy regardless of argument order.
        let a = vec![
            rec("passwords", "r1", 100, false, &[("dev-a", 1)]),
            rec("passwords", "r1", 1100, false, &[("dev-a", 11)]),
        ];
        let b = vec![rec("passwords", "r1", 100, false, &[("dev-b", 1)])];
        let ab = merge_bundles(&a, &b);
        let ba = merge_bundles(&b, &a);
        assert_eq!(ab, ba);
        assert_eq!(ab.len(), 2);
        assert!(ab.iter().any(|r| r.record_id == "r1-conflict-dev-b-1"));
    }

    #[test]
    fn seeded_multi_record_bundles_with_duplicates_commute() {
        // LCG seed 157: multi-record bundles where device A ships two
        // revisions of the same password (the v0.2.178 fold-order hazard)
        // and device B ships a concurrent edit. Invariants under both
        // argument orders and on re-merge: commutativity, idempotency,
        // exactly one winner per key plus exactly one conflict copy.
        let mut state: u64 = 157;
        let mut next = || { state = state.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407); ((state >> 33) as u32 % 1000) as i64 };
        for _ in 0..25 {
            let a1 = 400 + next();
            let a2 = a1 + 10 + next(); // later revision from A dominates a1
            let b_ts = 400 + next();
            let a = vec![
                rec("passwords", "r1", a1, false, &[("A", 1)]),
                rec("bookmarks", "k1", a1, false, &[("A", 1)]),
                rec("passwords", "r1", a2, false, &[("A", 2)]),
            ];
            let b = vec![
                rec("passwords", "r1", b_ts, false, &[("B", 1)]),
                rec("bookmarks", "k1", b_ts, false, &[("B", 1)]),
            ];
            let ab = merge_bundles(&a, &b);
            let ba = merge_bundles(&b, &a);
            assert_eq!(ab, ba, "argument order must not matter");
            assert_eq!(merge_bundles(&ab, &ab), ab, "self-merge is a no-op");
            assert_eq!(merge_bundles(&ab, &a), ab, "re-merging A is a no-op");
            assert_eq!(merge_bundles(&ab, &b), ab, "re-merging B is a no-op");
            // r1: one winner plus one conflict copy per non-winning record
            // from a different device than the winner (2 if A wins, 3 if B
            // wins and both A revisions are preserved); k1: one winner only.
            let r1: Vec<_> = ab.iter().filter(|r| r.record_id.starts_with("r1")).collect();
            assert!((2..=3).contains(&r1.len()), "r1 winner + conflict copies: {}", r1.len());
            assert_eq!(r1.iter().filter(|r| !r.record_id.contains("-conflict-")).count(), 1);
            assert_eq!(ab.iter().filter(|r| r.record_id == "k1").count(), 1);
        }
    }

    #[test]
    fn seeded_concurrent_merges_are_commutative_and_idempotent() {
        // Deterministic LCG (seed 42) generating concurrent edits on two devices.
        let mut state: u64 = 42;
        let mut next = || { state = state.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407); ((state >> 33) as u32 % 1000) as i64 };
        for _ in 0..30 {
            let a_ts = 400 + next();
            let b_ts = 400 + next();
            let a = vec![rec("passwords", "r1", a_ts, false, &[("A", 2), ("B", 1)])];
            let b = vec![rec("passwords", "r1", b_ts, false, &[("A", 1), ("B", 2)])];
            let ab = merge_bundles(&a, &b);
            let ba = merge_bundles(&b, &a);
            assert_eq!(ab.len(), 2, "password conflicts keep both");
            assert_eq!(ab, ba, "merge order must not matter");
            assert_eq!(merge_bundles(&ab, &b), ab, "re-merging the remote is a no-op");
            assert_eq!(merge_bundles(&ab, &a), ab, "re-merging the local is a no-op");
        }
        // Non-passwords: concurrent edits converge to exactly one winner, same either order.
        for _ in 0..30 {
            let a_ts = 400 + next();
            let b_ts = 400 + next();
            let a = vec![rec("bookmarks", "r1", a_ts, false, &[("A", 2), ("B", 1)])];
            let b = vec![rec("bookmarks", "r1", b_ts, false, &[("A", 1), ("B", 2)])];
            let ab = merge_bundles(&a, &b);
            assert_eq!(ab.len(), 1);
            assert_eq!(ab, merge_bundles(&b, &a));
        }
    }

    #[test]
    fn three_bundle_merge_all_orders_converge_seed300() {
        // LCG seed 300 generates 3 bundles; merging pairwise in all 6
        // orders must give identical sorted results, and re-merging the
        // result with itself is a fixed point.
        let mut state: u64 = 300;
        let mut next = move || {
            state = state.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            ((state >> 33) as u32 % 3) as usize
        };
        let mut bundles: Vec<Vec<SyncRecord>> = vec![Vec::new(), Vec::new(), Vec::new()];
        for i in 0..12 {
            let dev = ["A", "B", "C"][next()];
            let r = rec("passwords", &format!("r{}", i % 4), (i * 10) as i64, false, &[(dev, (i + 1) as i64)]);
            bundles[i % 3].push(r);
        }
        // Pairwise merge is NOT order-independent for conflict copies:
        // intermediate merges emit `*-conflict-*` copies a later merge
        // may re-suppress (v300 finding). Convergent invariant: the
        // WINNER set is identical in every order, and one-shot conflicts
        // are preserved (pairwise results are supersets).
        let one_shot = sort_records(merge_bundles(
            &bundles[0].iter().chain(&bundles[1]).cloned().collect::<Vec<_>>(),
            &bundles[2],
        ));
        let winner_keys: Vec<&str> = one_shot.iter().filter(|r| !r.record_id.contains("-conflict-")).map(|r| r.id.as_str()).collect();
        let mut orders = vec![[0usize, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
        orders.sort();
        for [a, b, c] in orders {
            let merged = merge_bundles(&bundles[a], &bundles[b]);
            let merged = sort_records(merge_bundles(&merged, &bundles[c]));
            let winners: Vec<&str> = merged.iter().filter(|r| !r.record_id.contains("-conflict-")).map(|r| r.id.as_str()).collect();
            assert_eq!(winners, winner_keys, "winner divergence order {a},{b},{c}");
            for r in &one_shot {
                if r.record_id.contains("-conflict-") {
                    assert!(merged.contains(r), "one-shot conflict {r:?} missing in order {a},{b},{c}");
                }
            }
        }
    }

    #[test]
    fn prune_tombstones_cutoff_boundary_277() {
        // cutoff = now - retention = 2000 - 1000 = 1000. Strict `< cutoff`:
        // updated_at == 999 pruned, == 1000 kept, == 1001 kept; live old rows kept.
        let records = vec![
            rec("bookmarks", "below", 999, true, &[("a", 1)]),
            rec("bookmarks", "at", 1000, true, &[("a", 1)]),
            rec("bookmarks", "above", 1001, true, &[("a", 1)]),
            rec("bookmarks", "live_old", 0, false, &[("a", 1)]),
        ];
        let kept = prune_tombstones(&records, 2000, 1000);
        let ids: Vec<&str> = kept.iter().map(|r| r.record_id.as_str()).collect();
        assert_eq!(ids, vec!["at", "above", "live_old"]);
        // retention 0: only tombstones strictly before `now` pruned.
        let kept0 = prune_tombstones(&records, 1000, 0);
        assert_eq!(kept0.len(), 3); // "below" (999 < 1000) pruned; "at" (== now) kept
    }
}
