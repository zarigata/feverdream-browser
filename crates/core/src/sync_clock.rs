//! Version-vector clocks ported from `packages/sync-core/src/index.ts`.
//! Pure; deterministic and canonicalized (sorted keys) for byte comparison.

use std::collections::BTreeMap;

pub type VersionVector = BTreeMap<String, i64>;

#[derive(Debug, PartialEq, Eq)]
pub enum ClockRelation { Equal, Before, After, Concurrent }

/// Port of `cloneClock`: keep only finite positive counters, floored.
pub fn clone_clock(clock: &VersionVector) -> VersionVector {
    clock.iter()
        .filter(|(_, v)| **v > 0)
        .map(|(k, v)| (k.clone(), *v))
        .collect()
}

/// Port of `compareClocks`: 'after' means a dominates b.
pub fn compare_clocks(a: &VersionVector, b: &VersionVector) -> ClockRelation {
    let mut a_greater = false;
    let mut b_greater = false;
    for key in a.keys().chain(b.keys()) {
        let av = a.get(key).copied().unwrap_or(0);
        let bv = b.get(key).copied().unwrap_or(0);
        if av > bv { a_greater = true; } else if bv > av { b_greater = true; }
    }
    match (a_greater, b_greater) {
        (false, false) => ClockRelation::Equal,
        (true, false) => ClockRelation::After,
        (false, true) => ClockRelation::Before,
        (true, true) => ClockRelation::Concurrent,
    }
}

/// Port of `dominates`: a >= b everywhere.
pub fn dominates(a: &VersionVector, b: &VersionVector) -> bool {
    matches!(compare_clocks(a, b), ClockRelation::After | ClockRelation::Equal)
}

/// Port of `mergeClocks`: pointwise maximum.
pub fn merge_clocks(a: &VersionVector, b: &VersionVector) -> VersionVector {
    let mut out = clone_clock(a);
    for (k, v) in b {
        if *v > 0 {
            let entry = out.entry(k.clone()).or_insert(0);
            *entry = (*entry).max(*v);
        }
    }
    out
}

/// Port of `bumpClock`: increment by at least 1.
pub fn bump_clock(clock: &VersionVector, device_id: &str, amount: i64) -> VersionVector {
    let mut out = clone_clock(clock);
    *out.entry(device_id.to_string()).or_insert(0) += amount.max(1);
    out
}

pub fn increment_clock(clock: &VersionVector, device_id: &str) -> VersionVector {
    bump_clock(clock, device_id, 1)
}

pub fn set_clock_counter(clock: &VersionVector, device_id: &str, counter: i64) -> VersionVector {
    let mut out = clone_clock(clock);
    let entry = out.entry(device_id.to_string()).or_insert(0);
    *entry = (*entry).max(counter);
    out
}

/// Port of `serializeClock`: canonical JSON with sorted keys.
/// (`parse_clock` lives in the integration layer — JSON parsing is
/// already covered by serde_json in the native crates.)
pub fn serialize_clock(clock: &VersionVector) -> String {
    let clean = clone_clock(clock);
    let inner: Vec<String> = clean.iter()
        .map(|(k, v)| format!("\"{}\":{}", json_escape(k), v))
        .collect();
    format!("{{{}}}", inner.join(","))
}

fn json_escape(s: &str) -> String {
    s.chars().map(|c| match c {
        '"' => "\\\"".to_string(),
        '\\' => "\\\\".to_string(),
        c if c.is_control() => format!("\\u{:04x}", c as u32),
        c => c.to_string(),
    }).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vv(pairs: &[(&str, i64)]) -> VersionVector {
        pairs.iter().map(|(k, v)| (k.to_string(), *v)).collect()
    }

    #[test]
    fn compare_relations() {
        assert_eq!(compare_clocks(&vv(&[]), &vv(&[])), ClockRelation::Equal);
        assert_eq!(compare_clocks(&vv(&[("a", 2)]), &vv(&[("a", 1)])), ClockRelation::After);
        assert_eq!(compare_clocks(&vv(&[("a", 1)]), &vv(&[("a", 2)])), ClockRelation::Before);
        assert_eq!(compare_clocks(&vv(&[("a", 2), ("b", 1)]), &vv(&[("a", 1), ("b", 2)])), ClockRelation::Concurrent);
    }

    #[test]
    fn merge_is_pointwise_max() {
        assert_eq!(
            merge_clocks(&vv(&[("a", 2), ("b", 1)]), &vv(&[("a", 1), ("b", 3), ("c", 1)])),
            vv(&[("a", 2), ("b", 3), ("c", 1)])
        );
    }

    #[test]
    fn bump_and_set() {
        assert_eq!(bump_clock(&vv(&[]), "dev", 0), vv(&[("dev", 1)])); // at least 1
        assert_eq!(increment_clock(&vv(&[("dev", 1)]), "dev"), vv(&[("dev", 2)]));
        assert_eq!(set_clock_counter(&vv(&[("dev", 5)]), "dev", 3), vv(&[("dev", 5)]));
        assert_eq!(set_clock_counter(&vv(&[("dev", 5)]), "dev", 9), vv(&[("dev", 9)]));
    }

    #[test]
    fn clone_drops_non_positive_and_serializes_sorted() {
        let dirty = vv(&[("b", 2), ("a", 0), ("c", -1)]);
        assert_eq!(clone_clock(&dirty), vv(&[("b", 2)]));
        assert_eq!(serialize_clock(&vv(&[("b", 2), ("a", 1)])), "{\"a\":1,\"b\":2}");
    }

    #[test]
    fn dominates_matches_compare() {
        assert!(dominates(&vv(&[("a", 2)]), &vv(&[("a", 1)])));
        assert!(dominates(&vv(&[("a", 1)]), &vv(&[("a", 1)])));
        assert!(!dominates(&vv(&[("a", 1), ("b", 2)]), &vv(&[("a", 2), ("b", 1)])));
    }

    #[test]
    fn bump_negative_amount_still_increments_by_one() {
        // amount.max(1): bump by -1 or 0 never decreases the counter.
        assert_eq!(bump_clock(&vv(&[("dev", 5)]), "dev", -1), vv(&[("dev", 6)]));
        assert_eq!(bump_clock(&vv(&[("dev", 5)]), "dev", 0), vv(&[("dev", 6)]));
        assert_eq!(bump_clock(&vv(&[]), "dev", -100), vv(&[("dev", 1)]));
    }

    #[test]
    fn compare_treats_missing_keys_as_zero() {
        assert_eq!(compare_clocks(&vv(&[("a", 1)]), &vv(&[])), ClockRelation::After);
        assert_eq!(compare_clocks(&vv(&[]), &vv(&[("a", 1)])), ClockRelation::Before);
        // Explicit 0 vs missing key: clone normalizes both away.
        assert_eq!(compare_clocks(&clone_clock(&vv(&[("a", 0)])), &vv(&[])), ClockRelation::Equal);
        assert!(dominates(&vv(&[("a", 1)]), &vv(&[])));
        assert!(dominates(&vv(&[]), &vv(&[])));
    }

    #[test]
    fn merge_skips_non_positive_and_is_idempotent() {
        let merged = merge_clocks(&vv(&[("a", 2)]), &vv(&[("b", 0), ("c", -3)]));
        assert_eq!(merged, vv(&[("a", 2)]));
        let once = merge_clocks(&vv(&[("a", 2), ("b", 1)]), &vv(&[("a", 1), ("b", 3)]));
        assert_eq!(merge_clocks(&once, &once), once);
        assert_eq!(merge_clocks(&once, &vv(&[("a", 2), ("b", 1)])), once);
    }
}
