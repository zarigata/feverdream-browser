//! Version-vector clocks ported from `packages/sync-core/src/index.ts`.
//! Pure; deterministic and canonicalized (sorted keys) for byte comparison.

use std::collections::BTreeMap;

pub type VersionVector = BTreeMap<String, i64>;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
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
    fn bump_and_set_boundaries() {
        // amount -1, 0, +1: bump always increases by at least 1
        assert_eq!(bump_clock(&vv(&[("dev", 5)]), "dev", -1), vv(&[("dev", 6)]));
        assert_eq!(bump_clock(&vv(&[("dev", 5)]), "dev", 0), vv(&[("dev", 6)]));
        assert_eq!(bump_clock(&vv(&[("dev", 5)]), "dev", 1), vv(&[("dev", 6)]));
        assert_eq!(bump_clock(&vv(&[]), "dev", -100), vv(&[("dev", 1)]));
        // set counter -1, 0, +1: max semantics, never decreases
        assert_eq!(set_clock_counter(&vv(&[("dev", 5)]), "dev", -1), vv(&[("dev", 5)]));
        assert_eq!(set_clock_counter(&vv(&[("dev", 5)]), "dev", 0), vv(&[("dev", 5)]));
        assert_eq!(set_clock_counter(&vv(&[("dev", 5)]), "dev", 6), vv(&[("dev", 6)]));
        // set on empty with -1 inserts 0 (entry created then max(0, -1) = 0)
        assert_eq!(set_clock_counter(&vv(&[]), "dev", -1), vv(&[("dev", 0)]));
        // merge with negative/zero entries drops them (clone_clock filter)
        assert_eq!(
            merge_clocks(&vv(&[("a", -1), ("b", 0)]), &vv(&[("a", 2)])),
            vv(&[("a", 2)])
        );
        // compare with zero/negative entries: missing keys count as 0
        assert_eq!(compare_clocks(&vv(&[("a", -5)]), &vv(&[])), ClockRelation::Before);
        assert_eq!(compare_clocks(&vv(&[("a", 0)]), &vv(&[])), ClockRelation::Equal);
    }

    #[test]
    fn serialize_escapes_special_device_ids() {
        assert_eq!(serialize_clock(&vv(&[("a\"b", 1)])), r#"{"a\"b":1}"#);
        assert_eq!(serialize_clock(&vv(&[("a\\b", 1)])), r#"{"a\\b":1}"#);
        assert_eq!(serialize_clock(&vv(&[("a\nb", 1)])), r#"{"a\u000ab":1}"#);
        assert_eq!(serialize_clock(&vv(&[])), "{}");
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
    fn set_counter_negative_does_not_decrease_or_insert_zero() {
        assert_eq!(set_clock_counter(&vv(&[("dev", 5)]), "dev", -1), vv(&[("dev", 5)]));
        assert_eq!(set_clock_counter(&vv(&[]), "dev", -1), vv(&[("dev", 0)])); // or_insert then max(0, -1)
        assert_eq!(set_clock_counter(&vv(&[]), "dev", 0), vv(&[("dev", 0)]));
        assert_eq!(serialize_clock(&vv(&[("dev", -1)])), "{}"); // clone drops non-positive
    }

    #[test]
    fn seeded_event_orders_converge() {
        // Two devices emit the same multiset of increments in different
        // orders (fixed seed 42). Merging either side's clock must give
        // the same result, and merge must be associative + idempotent.
        let mut state: u64 = 42;
        let mut next = move || {
            state = state.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            ((state >> 33) as u32 % 3) as usize // 0=A, 1=B, 2=C
        };
        let devices = ["A", "B", "C"];
        let mut events = Vec::new();
        for _ in 0..30 { events.push(devices[next()]); }
        let mut clock_fwd = vv(&[]);
        for d in &events { clock_fwd = increment_clock(&clock_fwd, d); }
        let mut clock_rev = vv(&[]);
        for d in events.iter().rev() { clock_rev = increment_clock(&clock_rev, d); }
        assert_eq!(clock_fwd, clock_rev, "increment order must not matter");
        // Split events 15/15 as two replicas, merge both ways. Merge is
        // pointwise MAX (not sum): each device's counter only advances on
        // its own device, so the merged clock is the max of the halves.
        let mut left = vv(&[]);
        for d in &events[..15] { left = increment_clock(&left, d); }
        let mut right = vv(&[]);
        for d in &events[15..] { right = increment_clock(&right, d); }
        let merged = merge_clocks(&left, &right);
        for d in devices {
            let expected = left.get(d).copied().unwrap_or(0).max(right.get(d).copied().unwrap_or(0));
            assert_eq!(merged.get(d).copied().unwrap_or(0), expected, "device {d}");
        }
        assert_eq!(merge_clocks(&right, &left), merged);
        assert_eq!(merge_clocks(&merged, &merged), merged);
        // A replica that merges the other's clock and re-bumps its own
        // device reaches the same state regardless of merge order.
        let mut a = merge_clocks(&left, &right);
        a = increment_clock(&a, "A");
        let mut b = merge_clocks(&right, &left);
        b = increment_clock(&b, "A");
        assert_eq!(a, b);
        assert_eq!(merge_clocks(&clock_fwd, &clock_fwd), clock_fwd);
        assert!(dominates(&clock_fwd, &left));
        assert!(dominates(&clock_fwd, &right));
    }

    #[test]
    fn merge_commutative_associative_and_compare_antisym_seed319() {
        let mut state: u64 = 319;
        let mut next = move || {
            state = state.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            ((state >> 33) as u32 % 5) as i64
        };
        let mk = |next: &mut dyn FnMut() -> i64| -> VersionVector {
            let mut c = VersionVector::new();
            for d in ["A", "B", "C"] { if next() > 0 { c.insert(d.into(), next()); } }
            c
        };
        for _ in 0..50 {
            let a = mk(&mut next); let b = mk(&mut next); let c = mk(&mut next);
            assert_eq!(merge_clocks(&a, &b), merge_clocks(&b, &a), "comm {a:?} {b:?}");
            assert_eq!(merge_clocks(&a, &a), clone_clock(&a), "idempotent {a:?}");
            assert_eq!(merge_clocks(&merge_clocks(&a, &b), &c), merge_clocks(&a, &merge_clocks(&b, &c)), "assoc {a:?} {b:?} {c:?}");
            assert_eq!(merge_clocks(&merge_clocks(&a, &b), &c), merge_clocks(&merge_clocks(&a, &c), &b), "merge order {a:?} {b:?} {c:?}");
            // Antisymmetry: compare(x,y) inverts compare(y,x).
            let (r, rev) = (compare_clocks(&a, &b), compare_clocks(&b, &a));
            let inv = |r: ClockRelation| match r {
                ClockRelation::Before => ClockRelation::After,
                ClockRelation::After => ClockRelation::Before,
                other => other,
            };
            assert_eq!(inv(r.clone()), rev, "antisym {a:?} {b:?}");
            // dominates agrees with compare.
            assert_eq!(dominates(&a, &b), matches!(r, ClockRelation::After | ClockRelation::Equal));
        }
    }

    #[test]
    fn bump_split_permutation_converges_seed292() {
        // Same total increments, split differently (2+1 vs 3, order
        // permuted): final clock must be identical.
        let mut a = vv(&[]);
        a = bump_clock(&a, "dev", 2); a = bump_clock(&a, "dev", 1);
        let mut b = vv(&[]);
        b = bump_clock(&b, "dev", 3);
        assert_eq!(a, b);
        // Interleaved devices, seed 292 LCG.
        let mut state: u64 = 292;
        let mut next = move || {
            state = state.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            ((state >> 33) as u32 % 4) as usize
        };
        let devices = ["A", "B", "C", "D"];
        let mut fwd = vv(&[]);
        let mut rev = vv(&[]);
        let mut seq = Vec::new();
        for _ in 0..24 { seq.push(devices[next()]); }
        for d in &seq { fwd = increment_clock(&fwd, d); }
        for d in seq.iter().rev() { rev = increment_clock(&rev, d); }
        assert_eq!(fwd, rev);
        // Compare symmetry: swapping arguments flips After/Before, keeps Concurrent/Equal.
        assert_eq!(compare_clocks(&fwd, &rev), ClockRelation::Equal);
        let less = vv(&[("A", 1)]);
        assert_eq!(compare_clocks(&less, &fwd), ClockRelation::Before);
        assert_eq!(compare_clocks(&fwd, &less), ClockRelation::After);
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
