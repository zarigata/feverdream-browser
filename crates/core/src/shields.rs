//! Pure Shields helpers ported from `apps/desktop/src/main/shields.ts`.
//! The Electron-bound `ShieldsService` stays in TypeScript; these decisions
//! are pure and security-relevant (request typing, origin normalization,
//! same-site checks, block categorization).

use crate::scoring::domain_of;

const ELECTRON_TYPES: &[&str] = &[
    "mainFrame", "subFrame", "stylesheet", "script", "image", "font",
    "object", "xhr", "ping", "cspReport", "media", "webSocket", "other",
];

/// Port of `mapResourceType`: Electron names pass through; common aliases
/// normalize; anything else becomes `other`.
pub fn map_resource_type(type_: Option<&str>) -> &'static str {
    if let Some(t) = type_ {
        if let Some(&canonical) = ELECTRON_TYPES.iter().find(|&&v| v == t) { return canonical; }
        match t.to_ascii_lowercase().as_str() {
            "document" | "main_frame" | "mainframe" => "mainFrame",
            "sub_frame" | "subframe" | "iframe" => "subFrame",
            "xmlhttprequest" | "fetch" | "xhr" => "xhr",
            "websocket" => "webSocket",
            "csp_report" | "cspreport" => "cspReport",
            _ => "other",
        }
    } else {
        "other"
    }
}

/// Port of `normalizeOrigin`: bare hosts gain an `https://` prefix; only
/// http/https origins are returned, everything else becomes empty.
pub fn normalize_origin(input: Option<&str>) -> String {
    let Some(input) = input.filter(|s| !s.is_empty()) else { return String::new() };
    let with_scheme = if has_scheme_slashes(input) { input.to_string() } else { format!("https://{input}") };
    let Ok(u) = url::Url::parse(&with_scheme) else { return String::new() };
    if u.scheme() != "http" && u.scheme() != "https" { return String::new(); }
    u.origin().ascii_serialization()
}

fn has_scheme_slashes(input: &str) -> bool {
    // ^[a-z][a-z0-9+.-]*:// (case-insensitive)
    let Some(idx) = input.find("://") else { return false };
    let scheme = &input[..idx];
    let mut chars = scheme.chars();
    matches!(chars.next(), Some(c) if c.is_ascii_alphabetic())
        && chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.'))
}

/// Port of `isSameSite`: exact match, or same eTLD+1 domain.
pub fn is_same_site(a: &str, b: &str) -> bool {
    if a.is_empty() || b.is_empty() { return false; }
    if a == b { return true; }
    domain_of(&format!("https://{a}")) == domain_of(&format!("https://{b}"))
}

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum ShieldCategory { Ads, Trackers, Scripts }

/// Port of `categorize`, taking the metadata category and the raw filter
/// text as plain values (the Electron `BlockingResponse` shape is not
/// needed for the decision).
pub fn categorize(
    meta_category_key: Option<&str>,
    meta_category_name: Option<&str>,
    filter_text: &str,
    request_type: &str,
) -> ShieldCategory {
    // TS: `if (meta?.category)` — presence of a category object is enough;
    // missing key/name interpolate as the literal string "undefined".
    // N-API callers pass both or neither in practice, but match TS anyway.
    if meta_category_key.is_some() || meta_category_name.is_some() {
        let key = meta_category_key.unwrap_or("undefined");
        let name = meta_category_name.unwrap_or("undefined");
        let combined = format!("{key} {name}").to_ascii_lowercase();
        if combined.contains("advert") || contains_word(&combined, "ad") || contains_word(&combined, "ads") {
            return ShieldCategory::Ads;
        }
        return ShieldCategory::Trackers;
    }
    let line = filter_text.to_ascii_lowercase();
    let ad_markers = [
        "doubleclick", "googlesyndication", "adsystem", "adservice", "adnxs",
        "advert", "banner", "sponsor", "promo",
    ];
    // TS regex also matches `/ad[sbv]?[\d/_-]` (path segments like /ads/1,
    // /ad/, /adsb/) and `(^|[^a-z])ads?([^a-z]|$)` — word-boundary ads? at
    // either end, which `contains_word` already covers for standalone
    // tokens; the path-segment arm needs a dedicated scan.
    if ad_markers.iter().any(|m| line.contains(m))
        || contains_word(&line, "ad") || contains_word(&line, "ads")
        || has_ad_path_segment(&line)
    {
        return ShieldCategory::Ads;
    }
    if request_type == "script" { ShieldCategory::Scripts } else { ShieldCategory::Trackers }
}

/// Port of the TS `/ad[sbv]?[\d/_-]/` arm: `/ad`, `/ads`, `/adb`, `/adv`
/// immediately followed by a digit, `/`, `_`, or `-`.
fn has_ad_path_segment(line: &str) -> bool {
    let bytes = line.as_bytes();
    let mut i = 0;
    while i + 2 < bytes.len() {
        if bytes[i] == b'/' && bytes[i + 1] == b'a' && bytes[i + 2] == b'd' {
            let mut j = i + 3;
            if j < bytes.len() && matches!(bytes[j], b's' | b'b' | b'v') { j += 1; }
            if j < bytes.len() && matches!(bytes[j], b'0'..=b'9' | b'/' | b'_' | b'-') {
                return true;
            }
            i = j;
            continue;
        }
        i += 1;
    }
    false
}

fn contains_word(haystack: &str, word: &str) -> bool {
    haystack.split(|c: char| !c.is_ascii_alphanumeric()).any(|tok| tok == word)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn same_site_oracle_and_resource_type_307() {
        // Independent oracle: same eTLD+1, incl. two-level suffixes.
        assert!(is_same_site("www.example.com", "mail.example.com"));
        assert!(is_same_site("example.com", "www.example.com"));
        assert!(is_same_site("a.b.example.co.uk", "c.example.co.uk"));
        assert!(!is_same_site("example.co.uk", "other.co.uk"));
        assert!(!is_same_site("example.com", "example.org"));
        assert!(!is_same_site("example.com", "notexample.com"));
        assert!(is_same_site("127.0.0.1", "127.0.0.1"));
        assert!(!is_same_site("127.0.0.1", "127.0.0.2"));
        assert!(!is_same_site("", "example.com"));
        assert!(!is_same_site("example.com", ""));
        // Exact-match short-circuit is case-sensitive (a == b only).
        assert!(is_same_site("Example.COM", "Example.COM"));
        // Resource-type oracle: aliases case-insensitive, canonical exact.
        assert_eq!(map_resource_type(Some("DOCUMENT")), "mainFrame");
        assert_eq!(map_resource_type(Some("Fetch")), "xhr");
        assert_eq!(map_resource_type(Some("IFRAME")), "subFrame");
        assert_eq!(map_resource_type(Some("subframe")), "subFrame");
        assert_eq!(map_resource_type(Some("Csp_Report")), "cspReport");
        assert_eq!(map_resource_type(Some(" mainFrame")), "other");
        assert_eq!(map_resource_type(Some("mainFrame ")), "other");
        assert_eq!(map_resource_type(None), "other");
        // normalize_origin: scheme-less gains https; non-http(s) dropped.
        assert_eq!(normalize_origin(Some("example.com")), "https://example.com/");
        assert_eq!(normalize_origin(Some("http://example.com:8080/x")), "http://example.com:8080/");
        assert_eq!(normalize_origin(Some("feverdream://newtab")), "");
        assert_eq!(normalize_origin(Some("")), "");
        assert_eq!(normalize_origin(None), "");
    }

    #[test]
    fn shields_parity_with_ts_oracle() {
        // Golden tables from apps/desktop/src/main/shields.ts over boundary
        // inputs: resource-type aliases/case, origin ports/schemes, same-site
        // domains, and ad path-segment / word-boundary categorization.
        let types: &[(Option<&str>, &str)] = &[
            (Some("script"), "script"),
            (Some("mainFrame"), "mainFrame"),
            (Some("document"), "mainFrame"),
            (Some("MAINFRAME"), "mainFrame"),
            (Some("main_frame"), "mainFrame"),
            (Some("fetch"), "xhr"),
            (Some("iframe"), "subFrame"),
            (Some("sub_frame"), "subFrame"),
            (Some("XMLHttpRequest"), "xhr"),
            (Some("WebSocket"), "webSocket"),
            (Some("websocket"), "webSocket"),
            (Some("csp_report"), "cspReport"),
            (Some("cspReport"), "cspReport"),
            (Some("eventsSource"), "other"),
            (Some("manifest"), "other"),
            (Some("prefetch"), "other"),
            (Some("preflight"), "other"),
            (Some("bogus"), "other"),
            (Some(""), "other"),
            (None, "other"),
            (Some("image"), "image"),
            (Some("ping"), "ping"),
            (Some("media"), "media"),
            (Some("stylesheet"), "stylesheet"),
            (Some("font"), "font"),
            (Some("object"), "object"),
            (Some("other"), "other"),
        ];
        for (input, expected) in types {
            assert_eq!(map_resource_type(*input), *expected, "map_resource_type {input:?}");
        }
        let origins: &[(Option<&str>, &str)] = &[
            (Some("example.com"), "https://example.com"),
            (Some("http://example.com:8080/path"), "http://example.com:8080"),
            (Some("https://example.com:443/"), "https://example.com"),
            (Some("https://example.com:80/"), "https://example.com:80"),
            (Some("http://example.com:80/"), "http://example.com"),
            (Some("ftp://example.com/"), ""),
            (Some(""), ""),
            (Some("garbage url"), ""),
            (Some("EXAMPLE.COM"), "https://example.com"),
            (Some("example.com:8080"), "https://example.com:8080"),
            (Some("feverdream://settings"), ""),
            (Some("https://user:pass@example.com/"), "https://example.com"),
            (Some("example.com/path"), "https://example.com"),
            (Some("  example.com  "), ""),
            (Some("https://[::1]:8080/"), "https://[::1]:8080"),
        ];
        for (input, expected) in origins {
            assert_eq!(normalize_origin(*input), *expected, "normalize_origin {input:?}");
        }
        let sites: &[((&str, &str), bool)] = &[
            (("example.com", "example.com"), true),
            (("sub.example.com", "other.example.com"), true),
            (("example.com", "other.com"), false),
            (("", "example.com"), false),
            (("example.com", ""), false),
            (("a.example.co.uk", "b.example.co.uk"), true),
            (("example.co.uk", "other.co.uk"), false),
            (("localhost", "localhost"), true),
            (("127.0.0.1", "127.0.0.2"), false),
            (("sub.example.com", "example.com"), true),
        ];
        for ((a, b), expected) in sites {
            assert_eq!(is_same_site(a, b), *expected, "is_same_site {a:?} {b:?}");
        }
        let cats: &[(Option<&str>, Option<&str>, &str, &str, ShieldCategory)] = &[
            (Some("advertising"), Some("Ads"), "", "script", ShieldCategory::Ads),
            (Some("telemetry"), Some("Tracking"), "", "script", ShieldCategory::Trackers),
            (None, None, "||example.com/ad", "image", ShieldCategory::Ads),
            (None, None, "||example.com/ad/", "image", ShieldCategory::Ads),
            (None, None, "||example.com/ad1", "image", ShieldCategory::Ads),
            (None, None, "||example.com/adb1", "image", ShieldCategory::Ads),
            (None, None, "||example.com/adv-x", "image", ShieldCategory::Ads),
            (None, None, "||example.com/adv", "image", ShieldCategory::Trackers),
            (None, None, "||example.com/ads", "image", ShieldCategory::Ads),
            (None, None, "||example.com/adx", "image", ShieldCategory::Trackers),
            (None, None, "||example.com/read/", "image", ShieldCategory::Trackers),
            (None, None, "||example.com/ad", "image", ShieldCategory::Ads),
            (None, None, "||ads.example^", "script", ShieldCategory::Ads),
            (None, None, "||doubleclick.net^", "image", ShieldCategory::Ads),
            (None, None, "||example.com^", "script", ShieldCategory::Scripts),
            (None, None, "||example.com^", "image", ShieldCategory::Trackers),
            (None, None, "||example.com/ad_s", "image", ShieldCategory::Ads),
            (None, None, "||example.com/ad-b", "image", ShieldCategory::Ads),
            (None, None, "||example.com/adsb", "image", ShieldCategory::Trackers),
            (None, None, "||example.com/adc", "image", ShieldCategory::Trackers),
            (None, None, "||example.com/xad/", "image", ShieldCategory::Trackers),
            (None, None, "||example.com/ads/", "image", ShieldCategory::Ads),
            (Some("other"), None, "", "image", ShieldCategory::Trackers),
            (None, Some("Ads"), "", "image", ShieldCategory::Ads),
            (None, None, "||banner.example^", "image", ShieldCategory::Ads),
            (None, None, "||example.com/promo", "image", ShieldCategory::Ads),
            (None, None, "||example.com/AD", "image", ShieldCategory::Ads),
            (None, None, "||example.com/AdS", "image", ShieldCategory::Ads),
        ];
        for (key, name, line, rtype, expected) in cats {
            assert_eq!(categorize(*key, *name, line, rtype), *expected, "categorize {line:?} {rtype}");
        }
    }

    #[test]
    fn resource_types_pass_through_and_normalize() {
        assert_eq!(map_resource_type(Some("script")), "script");
        assert_eq!(map_resource_type(Some("mainFrame")), "mainFrame");
        assert_eq!(map_resource_type(Some("document")), "mainFrame");
        assert_eq!(map_resource_type(Some("MAINFRAME")), "mainFrame");
        assert_eq!(map_resource_type(Some("fetch")), "xhr");
        assert_eq!(map_resource_type(Some("iframe")), "subFrame");
        assert_eq!(map_resource_type(Some("bogus")), "other");
        assert_eq!(map_resource_type(None), "other");
        assert_eq!(map_resource_type(Some("eventsSource")), "other");
    }

    #[test]
    fn origins_normalized() {
        assert_eq!(normalize_origin(Some("example.com")), "https://example.com");
        assert_eq!(normalize_origin(Some("http://example.com:8080/path")), "http://example.com:8080");
        assert_eq!(normalize_origin(Some("ftp://example.com/")), "");
        assert_eq!(normalize_origin(Some("")), "");
        assert_eq!(normalize_origin(None), "");
        assert_eq!(normalize_origin(Some("garbage url")), "");
    }

    #[test]
    fn same_site_uses_domain_heuristic() {
        assert!(is_same_site("example.com", "example.com"));
        assert!(is_same_site("sub.example.com", "other.example.com"));
        assert!(!is_same_site("example.com", "other.com"));
        assert!(!is_same_site("", "example.com"));
    }

    #[test]
    fn categorization_prefers_metadata() {
        assert_eq!(categorize(Some("advertising"), Some("Ads"), "", "script"), ShieldCategory::Ads);
        assert_eq!(categorize(Some("telemetry"), Some("Tracking"), "", "script"), ShieldCategory::Trackers);
    }

    #[test]
    fn ad_path_segment_boundaries() {
        assert_eq!(categorize(None, None, "||example.com/ad", "image"), ShieldCategory::Ads); // standalone word "ad" (word-boundary arm)
        assert_eq!(categorize(None, None, "||example.com/ad/", "image"), ShieldCategory::Ads);
        assert_eq!(categorize(None, None, "||example.com/ad1", "image"), ShieldCategory::Ads);
        assert_eq!(categorize(None, None, "||example.com/adb1", "image"), ShieldCategory::Ads);
        assert_eq!(categorize(None, None, "||example.com/adv-x", "image"), ShieldCategory::Ads);
        assert_eq!(categorize(None, None, "||example.com/adv", "image"), ShieldCategory::Trackers); // /adv at end
        assert_eq!(categorize(None, None, "||example.com/ads", "image"), ShieldCategory::Ads); // word ads
        assert_eq!(categorize(None, None, "||example.com/adx", "image"), ShieldCategory::Trackers); // x not in [sbv]
        assert_eq!(categorize(None, None, "||example.com/read/", "image"), ShieldCategory::Trackers); // no leading /
    }

    #[test]
    fn ad_path_segment_end_of_string_289() {
        // Loop guard `i + 2 < len` — "/ad" needs at least 3 bytes.
        assert_eq!(categorize(None, None, "/ad", "image"), ShieldCategory::Ads); // word-boundary arm
        assert_eq!(categorize(None, None, "x/ad", "image"), ShieldCategory::Ads);
        assert_eq!(categorize(None, None, "/adsb", "image"), ShieldCategory::Trackers); // no following digit/_/-/slash
        assert_eq!(categorize(None, None, "/adsb/", "image"), ShieldCategory::Trackers); // TS regex backtracks: [sbv]? takes 's', then 'b' blocks; retry without it, 's' blocks -> no match
        assert_eq!(categorize(None, None, "/ad_", "image"), ShieldCategory::Ads);
        assert_eq!(categorize(None, None, "/ad-", "image"), ShieldCategory::Ads);
        assert_eq!(categorize(None, None, "/a", "image"), ShieldCategory::Trackers); // too short
        assert_eq!(categorize(None, None, "/", "image"), ShieldCategory::Trackers);
        assert_eq!(categorize(None, None, "", "image"), ShieldCategory::Trackers);
    }

    #[test]
    fn metadata_partial_and_case() {
        assert_eq!(categorize(Some("advertising"), None, "", "image"), ShieldCategory::Ads);
        assert_eq!(categorize(None, Some("Ads"), "", "image"), ShieldCategory::Ads);
        assert_eq!(categorize(Some("other"), None, "", "image"), ShieldCategory::Trackers);
        assert_eq!(categorize(Some("ADVERT"), None, "", "image"), ShieldCategory::Ads);
    }

    #[test]
    fn categorization_falls_back_to_filter_text() {
        assert_eq!(categorize(None, None, "||ads.example^", "script"), ShieldCategory::Ads);
        assert_eq!(categorize(None, None, "||doubleclick.net^", "image"), ShieldCategory::Ads);
        assert_eq!(categorize(None, None, "||example.com^", "script"), ShieldCategory::Scripts);
        assert_eq!(categorize(None, None, "||example.com^", "image"), ShieldCategory::Trackers);
    }
}
