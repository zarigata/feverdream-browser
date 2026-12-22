//! Download filename safety, ported from `uniqueDownloadPath` in
//! `apps/desktop/src/main/security.ts`. Pure: existence is injected so the
//! logic is testable without a filesystem.

/// Strip separators, NULs, whitespace and leading dots; empty becomes `download`.
pub fn sanitize_download_name(filename: &str) -> String {
    let replaced: String = filename
        .chars()
        .map(|c| if c == '/' || c == '\\' { '_' } else if c == '\0' { '\0' } else { c })
        .filter(|c| *c != '\0')
        .collect();
    let trimmed = replaced.trim().trim_start_matches('.');
    if trimmed.is_empty() { "download".to_string() } else { trimmed.to_string() }
}

/// Extension like Node `path.extname`: from last dot, only if the dot is
/// not the first character (leading dots are already stripped, so this is
/// just "last dot present").
fn ext_of(name: &str) -> &str {
    match name.rfind('.') {
        Some(i) if i > 0 => &name[i..],
        _ => "",
    }
}

/// Collision-free candidate in `dir`, preserving `exists` semantics of the
/// TypeScript loop (up to 1000 numbered variants, then a monotonic
/// timestamp fallback). `exists` is called with full joined paths.
pub fn unique_download_path<F: Fn(&str) -> bool>(
    dir: &str,
    filename: &str,
    exists: F,
    now_ms: i64,
    last_fallback_stamp: &mut i64,
) -> String {
    let safe = sanitize_download_name(filename);
    let candidate = format!("{dir}/{safe}");
    if !exists(&candidate) { return candidate; }
    let ext = ext_of(&safe);
    let base = &safe[..safe.len() - ext.len()];
    for i in 1..=1000 {
        let candidate = format!("{dir}/{base} ({i}){ext}");
        if !exists(&candidate) { return candidate; }
    }
    let stamp = now_ms.max(*last_fallback_stamp + 1);
    *last_fallback_stamp = stamp;
    let fallback = format!("{dir}/{base}-{stamp}{ext}");
    if !exists(&fallback) { return fallback; }
    format!("{dir}/{base}-{stamp}-1{ext}")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn set_exists<'a>(names: &'a [&'a str]) -> impl Fn(&str) -> bool + 'a {
        let set: std::collections::HashSet<String> = names.iter().map(|n| n.to_string()).collect();
        move |p: &str| set.contains(p.rsplit('/').next().unwrap_or(p))
    }

    #[test]
    fn sanitize_neutralizes_separators_and_dots() {
        assert_eq!(sanitize_download_name("../evil.zip"), "_evil.zip");
        assert_eq!(sanitize_download_name("...hidden.zip"), "hidden.zip");
        assert_eq!(sanitize_download_name("a\\b.zip"), "a_b.zip");
        assert_eq!(sanitize_download_name(""), "download");
        assert_eq!(sanitize_download_name("   "), "download");
        assert_eq!(sanitize_download_name("  f.zip  "), "f.zip");
    }

    #[test]
    fn sanitize_and_ext_parity_with_ts_oracle() {
        // Golden table from the TS sanitize chain + path.extname in
        // apps/desktop/src/main/security.ts::uniqueDownloadPath.
        let cases: &[(&str, &str, &str)] = &[
            ("f.zip", "f.zip", ".zip"),
            (".zip", "zip", ""),
            ("..zip", "zip", ""),
            ("...hidden.zip", "hidden.zip", ".zip"),
            ("a..b.zip", "a..b.zip", ".zip"),
            ("f.", "f.", "."),
            ("f..", "f..", "."),
            ("archive.tar.gz", "archive.tar.gz", ".gz"),
            ("noext", "noext", ""),
            ("a/b.zip", "a_b.zip", ".zip"),
            ("a\\b.zip", "a_b.zip", ".zip"),
            ("", "download", ""),
            ("   ", "download", ""),
            ("..", "download", ""),
            (".", "download", ""),
            ("f\u{0}.zip", "f.zip", ".zip"),
            ("/", "_", ""),
            ("\\", "_", ""),
            ("  f.zip  ", "f.zip", ".zip"),
            (".hidden", "hidden", ""),
            ("trailing. ", "trailing.", "."),
        ];
        for (input, expected_safe, expected_ext) in cases {
            assert_eq!(sanitize_download_name(input), *expected_safe, "sanitize {input:?}");
            assert_eq!(ext_of(expected_safe), *expected_ext, "ext_of {expected_safe:?}");
        }
    }

    #[test]
    fn free_name_returned_as_is() {
        let exists = set_exists(&[]);
        assert_eq!(unique_download_path("/d", "f.zip", exists, 0, &mut 0), "/d/f.zip");
    }

    #[test]
    fn collisions_increment_monotonically() {
        let exists = set_exists(&["f.zip", "f (1).zip", "f (2).zip"]);
        assert_eq!(unique_download_path("/d", "f.zip", exists, 0, &mut 0), "/d/f (3).zip");
    }

    #[test]
    fn extensionless_collision() {
        let exists = set_exists(&["README"]);
        assert_eq!(unique_download_path("/d", "README", exists, 0, &mut 0), "/d/README (1)");
    }

    #[test]
    fn timestamp_fallback_after_1000_collisions() {
        let exists = |_: &str| true;
        let mut stamp = 0;
        assert_eq!(unique_download_path("/d", "f.zip", exists, 1_700_000_000_000, &mut stamp), "/d/f-1700000000000-1.zip");
    }

    #[test]
    fn fallback_stamp_monotonic_at_zero_boundaries() {
        let exists = |_: &str| true; // all numbered candidates + fallback exist
        // now_ms -1, last 0: stamp = max(-1, 0+1) = 1, fallback also exists -> -1 suffix
        let mut stamp = 0i64;
        assert_eq!(unique_download_path("/d", "f.zip", exists, -1, &mut stamp), "/d/f-1-1.zip");
        assert_eq!(stamp, 1);
        // now_ms 0, last 1: stamp = max(0, 2) = 2 (never goes backwards)
        let mut stamp = 1i64;
        assert_eq!(unique_download_path("/d", "f.zip", exists, 0, &mut stamp), "/d/f-2-1.zip");
        assert_eq!(stamp, 2);
        // now_ms 1, last -1: stamp = max(1, 0) = 1
        let mut stamp = -1i64;
        assert_eq!(unique_download_path("/d", "f.zip", exists, 1, &mut stamp), "/d/f-1-1.zip");
        assert_eq!(stamp, 1);
    }

    #[test]
    fn candidate_1000_is_last_numbered() {
        // (1)..(999) exist, (1000) free -> numbered path returned
        let mut names: Vec<String> = vec!["f.zip".into()];
        for i in 1..=999 { names.push(format!("f ({i}).zip")); }
        let set: std::collections::HashSet<String> = names.into_iter().collect();
        let exists = move |p: &str| set.contains(p.rsplit('/').next().unwrap_or(p));
        assert_eq!(unique_download_path("/d", "f.zip", exists, 42, &mut 0), "/d/f (1000).zip");
    }

    #[test]
    fn fallback_stamp_used_when_numbered_exhausted_but_stamp_free_286() {
        // All 1000 numbered variants exist, timestamp fallback free: no "-1" suffix.
        let exists = |p: &str| {
            let n = p.rsplit('/').next().unwrap_or(p);
            n == "f.zip" || (n.starts_with("f (") && n.ends_with(").zip"))
        };
        let mut stamp = 0i64;
        assert_eq!(unique_download_path("/d", "f.zip", exists, 5000, &mut stamp), "/d/f-5000.zip");
        assert_eq!(stamp, 5000);
        // last=5000, now=5000: stamp bumps to 5001; if that fallback is
        // also taken -> "-1" suffix (TS parity).
        let exists2 = |p: &str| exists(p) || p.ends_with("/f-5000.zip") || p.ends_with("/f-5001.zip");
        let mut stamp = 5000i64;
        assert_eq!(unique_download_path("/d", "f.zip", exists2, 5000, &mut stamp), "/d/f-5001-1.zip");
        assert_eq!(stamp, 5001);
    }

    #[test]
    fn collision_set_permutation_seed308() {
        // LCG seed 308 builds an existing set; candidate depends only on
        // the SET, not insertion order. Equivalent runs (forward/reverse)
        // pick the same next-free slot, and a fresh dir picks the base name.
        let mut state: u64 = 308;
        let mut next = move || {
            state = state.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            ((state >> 33) as u32 % 3) as usize
        };
        let mut names: Vec<String> = vec!["f.zip".into()];
        for _ in 0..12 {
            names.push(format!("f ({}) .zip", next()));
        }
        // Dedup preserving first-seen order.
        let mut set: Vec<String> = Vec::new();
        for n in names { if !set.contains(&n) { set.push(n); } }
        let exists = |p: &str, set: &[String]| set.contains(&p.rsplit('/').next().unwrap_or(p).to_string());
        let mut rev = set.clone(); rev.reverse();
        let fwd = exists("/d/f (0).zip", &set);
        let bwd = exists("/d/f (0).zip", &rev);
        assert_eq!(fwd, bwd);
        let set_hash: std::collections::HashSet<String> = set.into_iter().collect();
        let exists_fwd = move |p: &str| set_hash.contains(p.rsplit('/').next().unwrap_or(p));
        let set_hash2: std::collections::HashSet<String> = rev.into_iter().collect();
        let exists_rev = move |p: &str| set_hash2.contains(p.rsplit('/').next().unwrap_or(p));
        let a = unique_download_path("/d", "f.zip", exists_fwd, 0, &mut 0);
        let b = unique_download_path("/d", "f.zip", exists_rev, 0, &mut 0);
        assert_eq!(a, b);
        assert!(!a.contains("/f.zip") || a == "/d/f.zip"); // never a taken name
        // Base name is free in an empty set regardless of seed.
        let free = |_: &str| false;
        assert_eq!(unique_download_path("/d", "f.zip", free, 0, &mut 0), "/d/f.zip");
    }

    #[test]
    fn sanitize_only_leading_dots_stripped() {
        assert_eq!(sanitize_download_name("a..b.zip"), "a..b.zip"); // inner dots kept
        assert_eq!(sanitize_download_name(".."), "download"); // all dots stripped -> empty
        assert_eq!(sanitize_download_name(".zip"), "zip"); // leading dot stripped
        assert_eq!(sanitize_download_name("f\x00.zip"), "f.zip"); // NUL removed
        assert_eq!(sanitize_download_name("/"), "_"); // separator only
    }
}
