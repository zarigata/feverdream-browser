//! Omnibox resolution ported from `resolveAddress` / `normalizeNavUrl` in
//! `apps/desktop/src/shared/url.ts`. Search-engine data stays in
//! TypeScript; the decision is pure given an injected search-URL builder.

use crate::address::{has_scheme, looks_like_url, valid_authority};

/// Port of `resolveAddress`, with `search_url` injected (the TypeScript
/// `searchUrlFor`). `homepage` is used for blank input.
pub fn resolve_address<S: Fn(&str) -> String>(
    input: &str,
    homepage: Option<&str>,
    search_url: S,
) -> (String, bool) {
    let value = input.trim();
    if value.is_empty() {
        return (homepage.unwrap_or("feverdream://newtab").to_string(), false);
    }
    if value.to_ascii_lowercase().starts_with("feverdream:") {
        let normalized = if value.to_ascii_lowercase().starts_with("feverdream://") {
            value.to_string()
        } else {
            format!("feverdream://{}", &value["feverdream:".len()..])
        };
        if !valid_authority(&normalized) || value.chars().any(char::is_whitespace) {
            return (search_url(value), true);
        }
        return (normalized, false);
    }
    let lower = value.to_ascii_lowercase();
    if lower.starts_with("about:") || lower.starts_with("chrome:") || lower.starts_with("brave:") {
        return (value.to_string(), false);
    }
    if has_scheme(value) && !value.chars().any(char::is_whitespace) && looks_like_url(value) && valid_authority(value) {
        if lower.starts_with("javascript:") || lower.starts_with("vbscript:") || lower.starts_with("file:") || lower.starts_with("data:") {
            return (search_url(value), true);
        }
        return (value.to_string(), false);
    }
    if looks_like_url(value) {
        let host_part = value.split(['/', '?', '#']).next().unwrap_or(value);
        let host_only = host_part.split(':').next().unwrap_or(host_part);
        let groups: Vec<&str> = host_only.split('.').collect();
        let ipv4_like = groups.len() == 4
            && groups.iter().all(|g| !g.is_empty() && g.len() <= 3 && g.bytes().all(|b| b.is_ascii_digit()));
        if host_only.eq_ignore_ascii_case("localhost") || ipv4_like {
            return (format!("http://{value}"), false);
        }
        return (format!("https://{value}"), false);
    }
    (search_url(value), true)
}

/// Port of `normalizeNavUrl` for `feverdream:` inputs and the empty case.
/// Non-internal inputs delegate to `resolve_address`.
pub fn normalize_nav_url<S: Fn(&str) -> String>(url: &str, search_url: S) -> String {
    let trimmed = url.trim();
    if trimmed.is_empty() { return "feverdream://newtab".to_string(); }
    if trimmed.to_ascii_lowercase().starts_with("feverdream:") {
        let after_scheme = &trimmed["feverdream:".len()..];
        let after_slashes = after_scheme.trim_start_matches('/');
        let page = after_slashes
            .split(['/', '?', '#'])
            .next()
            .unwrap_or("")
            .to_ascii_lowercase();
        let page = if page.is_empty() { "newtab" } else { &page };
        // Tail: everything after `feverdream://<page>` that starts with /, ? or #.
        let rest = after_scheme.trim_start_matches('/');
        let tail = match rest.find('/') {
            Some(idx) => &rest[idx..],
            None => match rest.find('?') {
                Some(idx) => &rest[idx..],
                None => match rest.find('#') {
                    Some(idx) => &rest[idx..],
                    None => "",
                },
            },
        };
        let _ = tail;
        // `page` is lowercased but `rest` may not be: strip case-insensitively.
        let tail = if rest.len() >= page.len() && rest[..page.len()].eq_ignore_ascii_case(page) {
            let r = &rest[page.len()..];
            if r.starts_with('/') || r.starts_with('?') || r.starts_with('#') { r } else { "" }
        } else {
            ""
        };
        return format!("feverdream://{page}{tail}");
    }
    resolve_address(trimmed, None, search_url).0
}

#[cfg(test)]
mod tests {
    use super::*;

    fn search(q: &str) -> String { format!("https://search.example/?q={q}") }

    #[test]
    fn equivalent_sequences_seed304() {
        // LCG seed 304: permute case/whitespace/slash variants of the
        // same target; the destination (pre-search) must be invariant,
        // the search flag invariant, and hostile schemes always search.
        let mut state: u64 = 304;
        let mut next = move || {
            state = state.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            (state >> 33) as u32
        };
        let targets: &[(&str, &str)] = &[
            ("example.com", "https://example.com"),
            ("localhost:3000", "http://localhost:3000"),
            ("127.0.0.1", "http://127.0.0.1"),
            ("feverdream:settings", "feverdream://settings"),
        ];
        for (base, expected) in targets {
            let mut seq = Vec::new();
            for _ in 0..8 {
                let mut s = base.to_string();
                if next() % 2 == 1 { s = s.to_ascii_uppercase(); }
                if next() % 2 == 1 { s = format!("  {s}  "); }
                seq.push(s);
            }
            let first = resolve_address(&seq[0], None, search);
            assert_eq!(first.1, false, "{base} first {seq:?}");
            assert_eq!(first.0.to_ascii_lowercase(), expected.to_ascii_lowercase(), "{base} first {seq:?}");
            for variant in &seq[1..] {
                let got = resolve_address(variant, None, search);
                assert_eq!(got.1, false, "{base} flag {variant:?}");
                assert!(got.0.to_ascii_lowercase().ends_with(&expected.to_ascii_lowercase().trim_start_matches("https://").trim_start_matches("http://").trim_start_matches("feverdream://")), "{base} dest {variant:?} -> {got:?}");
            }
            // Hostile schemes: every case permutation searches.
            for hostile in ["JAVASCRIPT:alert(1)", "JavaScript:alert(1)", "FILE:///etc/passwd", "Data:text/html,x"] {
                assert!(resolve_address(hostile, None, search).1, "hostile {hostile}");
            }
        }
    }

    #[test]
    fn blank_uses_homepage() {
        assert_eq!(resolve_address("  ", Some("feverdream://newtab"), search), ("feverdream://newtab".into(), false));
        assert_eq!(resolve_address("", None, search), ("feverdream://newtab".into(), false));
    }

    #[test]
    fn internal_and_scheme_handling() {
        assert_eq!(resolve_address("feverdream:settings", None, search), ("feverdream://settings".into(), false));
        assert_eq!(resolve_address("feverdream://x:99999/", None, search), ("https://search.example/?q=feverdream://x:99999/".into(), true));
        assert_eq!(resolve_address("about:blank", None, search), ("about:blank".into(), false));
        assert_eq!(resolve_address("https://example.com/", None, search), ("https://example.com/".into(), false));
        assert_eq!(resolve_address("javascript:alert(1)", None, search), ("https://search.example/?q=javascript:alert(1)".into(), true));
    }

    #[test]
    fn host_like_inputs_get_scheme() {
        assert_eq!(resolve_address("example.com", None, search), ("https://example.com".into(), false));
        assert_eq!(resolve_address("localhost:3000", None, search), ("http://localhost:3000".into(), false));
        assert_eq!(resolve_address("127.0.0.1", None, search), ("http://127.0.0.1".into(), false));
        assert_eq!(resolve_address("hello world", None, search), ("https://search.example/?q=hello world".into(), true));
    }

    #[test]
    fn normalize_case_and_tail_boundaries() {
        assert_eq!(normalize_nav_url("feverdream://Settings", search), "feverdream://settings");
        assert_eq!(normalize_nav_url("feverdream://Settings#Shields", search), "feverdream://settings#Shields");
        assert_eq!(normalize_nav_url("feverdream://settings/sub/page", search), "feverdream://settings/sub/page");
        assert_eq!(normalize_nav_url("feverdream://", search), "feverdream://newtab");
        assert_eq!(normalize_nav_url("feverdream:", search), "feverdream://newtab");
        assert_eq!(normalize_nav_url("feverdream://settings?", search), "feverdream://settings?");
        assert_eq!(normalize_nav_url("FEVERDREAM://SETTINGS", search), "feverdream://settings");
    }

    #[test]
    fn resolve_dangerous_scheme_boundaries() {
        assert_eq!(resolve_address("file:///etc/passwd", None, search), ("https://search.example/?q=file:///etc/passwd".into(), true));
        assert_eq!(resolve_address("data:text/html,<h1>", None, search), ("https://search.example/?q=data:text/html,<h1>".into(), true));
        assert_eq!(resolve_address("vbscript:msgbox", None, search), ("https://search.example/?q=vbscript:msgbox".into(), true));
        assert_eq!(resolve_address("mailto:a@b.com", None, search), ("mailto:a@b.com".into(), false));
        assert_eq!(resolve_address("256.1.1.1", None, search), ("https://search.example/?q=256.1.1.1".into(), true));
        assert_eq!(resolve_address("255.255.255.255:80", None, search), ("http://255.255.255.255:80".into(), false));
    }

    #[test]
    fn normalize_preserves_deep_links() {
        assert_eq!(normalize_nav_url("feverdream://settings#shields", search), "feverdream://settings#shields");
        assert_eq!(normalize_nav_url("feverdream:settings?tab=privacy", search), "feverdream://settings?tab=privacy");
        assert_eq!(normalize_nav_url("", search), "feverdream://newtab");
        assert_eq!(normalize_nav_url("example.com", search), "https://example.com");
    }
}
