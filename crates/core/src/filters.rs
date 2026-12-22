//! Pure filter-list helpers ported from `apps/desktop/src/main/filters.ts`.
//! `is_public_https_url` shares the private-host guard with `doh`.

/// Private-host check shared with DoH — re-exported for parity testing.
pub use crate::doh::is_private_host;

/// Port of `isPublicHttpsUrl`: https only, public host only.
pub fn is_public_https_url(value: &str) -> bool {
    let Ok(u) = url::Url::parse(value.trim()) else { return false };
    if u.scheme() != "https" { return false; }
    let host = u.host_str().unwrap_or_default().to_ascii_lowercase();
    !is_private_host(&host)
}

/// Port of `countRules`: non-empty, non-comment (`!`), non-metadata (`[`) lines.
pub fn count_rules(text: &str) -> usize {
    text.lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with('!') && !line.starts_with('['))
        .count()
}

pub const MAX_LIST_BYTES: usize = 25 * 1024 * 1024;

/// Port of `declaresOversize`: true only for a finite declared length above the cap.
pub fn declares_oversize(content_length: Option<&str>) -> bool {
    content_length
        .and_then(|s| s.trim().parse::<f64>().ok())
        .is_some_and(|len| len.is_finite() && len > MAX_LIST_BYTES as f64)
}

/// Sanitize a filter-list id the way `listCachePath` does: keep
/// `[a-z0-9._-]`, everything else becomes `_`.
pub fn sanitize_list_id(id: &str) -> String {
    id.chars()
        .map(|c| if c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-') { c } else { '_' })
        .collect()
}

/// Smoke-parity guard: the DoH registry must stay reachable through the
/// filters surface (same shared helper).
#[cfg(test)]
fn _doh_registry_reachable() -> bool {
    crate::doh::DOH_PROVIDERS.iter().all(|p| crate::doh::resolve_doh_url(p.id).is_some())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn public_https_only() {
        assert!(is_public_https_url("https://easylist.to/easylist.txt"));
        assert!(is_public_https_url("  https://example.com/list.txt  "));
        assert!(!is_public_https_url("http://example.com/"));
        assert!(!is_public_https_url("https://localhost/"));
        assert!(!is_public_https_url("https://127.0.0.1/"));
        assert!(!is_public_https_url("https://[::1]/"));
        assert!(!is_public_https_url("garbage"));
        assert!(!is_public_https_url(""));
    }

    #[test]
    fn rule_counting() {
        let text = "! comment\n\n[Adblock Plus 2.0]\n||ads.example^\n@@||allowed.example^\n  \n! tail\n";
        assert_eq!(count_rules(text), 2);
        assert_eq!(count_rules(""), 0);
        assert_eq!(count_rules("! only comments\n[meta]\n"), 0);
    }

    #[test]
    fn oversize_declaration() {
        assert!(declares_oversize(Some("26214433")));
        assert!(!declares_oversize(Some("26214400"))); // exactly at cap: not oversize
        assert!(!declares_oversize(Some("100")));
        assert!(!declares_oversize(None));
        assert!(!declares_oversize(Some("NaN")));
    }

    #[test]
    fn list_id_sanitized() {
        assert_eq!(sanitize_list_id("easy-list_1.0"), "easy-list_1.0");
        assert_eq!(sanitize_list_id("../evil"), ".._evil");
        assert_eq!(sanitize_list_id("a/b c"), "a_b_c");
    }

    #[test]
    fn list_id_unicode_and_case() {
        assert_eq!(sanitize_list_id(""), "");
        assert_eq!(sanitize_list_id("EasyList"), "EasyList"); // uppercase kept
        assert_eq!(sanitize_list_id("café-list"), "caf_-list"); // non-ASCII -> _
        assert_eq!(sanitize_list_id(".."), ".."); // dots kept verbatim
        assert_eq!(sanitize_list_id("a b/c:d"), "a_b_c_d");
    }

    #[test]
    fn count_rules_trimmed_comment_and_metadata() {
        assert_eq!(count_rules("  ! indented comment\n"), 0);
        assert_eq!(count_rules("  [Adblock Plus]\n"), 0);
        assert_eq!(count_rules("@@||allowed^\n"), 1); // exception rule counts
        assert_eq!(count_rules("!comment-with-no-space\n||a^\n"), 1);
        assert_eq!(count_rules("\n\n\n"), 0);
    }

    #[test]
    fn doh_registry_reachable() {
        assert!(_doh_registry_reachable());
    }

    #[test]
    fn count_rules_crlf_and_cr_line_endings() {
        assert_eq!(count_rules("||a^\r\n||b^\r\n"), 2);
        // Lone CR does NOT split in either implementation (TS /\r?\n/, Rust lines()).
        assert_eq!(count_rules("||a^\r||b^\r"), 1);
        assert_eq!(count_rules("! c\r\n\r\n[meta]\r\n||a^\r\n"), 1);
        assert_eq!(count_rules("  ||indented^  \n"), 1);
        assert_eq!(count_rules("!not-a-rule\n"), 0);
    }

    #[test]
    fn oversize_at_cap_plus_one_and_fractional() {
        assert!(declares_oversize(Some("26214401"))); // cap + 1
        assert!(declares_oversize(Some("26214400.5"))); // fractional above cap
        assert!(!declares_oversize(Some("26214399.9")));
        assert!(!declares_oversize(Some("-1")));
        assert!(!declares_oversize(Some("Infinity")));
        assert!(declares_oversize(Some("  26214401  ")));
    }

    #[test]
    fn public_https_rejects_private_ips_with_ports() {
        assert!(!is_public_https_url("https://127.0.0.1:443/"));
        assert!(!is_public_https_url("https://10.0.0.5/"));
        assert!(!is_public_https_url("https://192.168.1.1/"));
        assert!(is_public_https_url("https://example.com:443/list.txt"));
        assert!(is_public_https_url("HTTPS://EXAMPLE.COM/"));
    }
}
