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
}
