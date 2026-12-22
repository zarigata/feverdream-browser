//! Pure navigation-policy core, ported from `apps/desktop/src/main/url-policy.ts`
//! and `parse_internal_url` / `is_internal_url` in `apps/desktop/src/shared/url.ts`.
//!
//! No Electron, no I/O. The TypeScript layer remains authoritative until the
//! parity harness proves byte-for-byte agreement; this crate is the Rust
//! reference implementation for the security boundary.

pub mod address;
pub mod crypto;
pub mod data_keys;
pub mod db_safety;
pub mod doh;
pub mod mods;
pub mod permissions;
pub mod resolve;
pub mod download;
pub mod filters;
pub mod scoring;
pub mod seal;
pub mod kdf;
pub mod settings;
pub mod sync_clock;
pub mod sync_merge;
pub mod shields;

pub const EXTERNAL_PROTOCOLS: &[&str] = &[
    "mailto:", "tel:", "sms:", "magnet:", "webcal:", "irc:", "ircs:",
    "spotify:", "steam:", "discord:", "slack:",
];

/// `file:` blocked so untrusted settings/redirects can never read local disk;
/// `data:`/`blob:` stay allowed (opaque origin / web-app assets).
const HARD_BLOCKED: &[&str] = &["javascript:", "vbscript:", "file:"];

const INTERNAL_PAGES: &[&str] = &[
    "newtab", "settings", "history", "bookmarks", "downloads", "passwords",
    "mods", "performance", "about", "privacy", "shortcuts", "import",
    "licenses", "error",
];

const SHELL_DOCS: &[&str] = &["index.html", "index.internal.html"];
const INTERNAL_ASSET_HOST: &str = "internal";

#[derive(Debug, PartialEq, Eq)]
pub struct InternalUrl {
    pub page: String,
    pub is_asset: bool,
}

fn proto_colon(url: &str) -> Option<String> {
    url::Url::parse(url).ok().map(|u| format!("{}:", u.scheme().to_ascii_lowercase()))
}

/// Port of `parseInternalUrl`.
pub fn parse_internal_url(url: &str) -> Option<InternalUrl> {
    if !url.to_ascii_lowercase().starts_with("feverdream://") { return None; }
    let Ok(u) = url::Url::parse(url) else { return None };
    let host = u.host_str().unwrap_or_default().to_ascii_lowercase();
    if host == INTERNAL_ASSET_HOST {
        if u.path().starts_with("/assets/") || u.path() == "/favicon.ico" || u.path() == "/favicon.svg" {
            return Some(InternalUrl { page: String::new(), is_asset: true });
        }
        let raw = u.path().trim_start_matches('/').split('/').next().unwrap_or("");
        let page = if raw.is_empty() { "newtab".to_string() } else { raw.to_ascii_lowercase() };
        return Some(InternalUrl { page, is_asset: false });
    }
    Some(InternalUrl { page: host, is_asset: false })
}

/// Port of `isInternalUrl`.
pub fn is_internal_url(url: &str) -> bool {
    let Some(parsed) = parse_internal_url(url) else { return false };
    if parsed.is_asset { return false; }
    if SHELL_DOCS.contains(&parsed.page.as_str()) {
        let inner = url::Url::parse(url).ok()
            .and_then(|u| u.query_pairs().find(|(k, _)| k == "url").map(|(_, v)| v.into_owned()))
            .unwrap_or_default();
        return inner.to_ascii_lowercase().starts_with("feverdream://");
    }
    INTERNAL_PAGES.contains(&parsed.page.as_str())
}

pub fn is_external_protocol(url: &str) -> bool {
    proto_colon(url).map_or(false, |p| EXTERNAL_PROTOCOLS.contains(&p.as_str()))
}

/// True when a tab navigation should be refused outright.
pub fn is_blocked_nav(url: &str) -> bool {
    let Some(proto) = proto_colon(url) else { return true };
    if HARD_BLOCKED.contains(&proto.as_str()) || EXTERNAL_PROTOCOLS.contains(&proto.as_str()) {
        return true;
    }
    if proto == "feverdream:" {
        return parse_internal_url(url).map_or(true, |p| p.is_asset);
    }
    false
}

/// Returns a safe URL to load: internal pages stay, blocked becomes about:blank.
pub fn sanitize_nav_url(url: &str) -> String {
    if is_blocked_nav(url) { "about:blank".to_string() } else { url.to_string() }
}

#[derive(Debug, PartialEq, Eq)]
pub enum Security { Secure, Insecure, Internal, Unknown }

/// Port of `securityForUrl`.
pub fn security_for_url(url: &str) -> Security {
    if url.is_empty() { return Security::Unknown; }
    if is_internal_url(url) { return Security::Internal; }
    let Ok(u) = url::Url::parse(url) else { return Security::Unknown };
    match u.scheme() {
        "https" | "wss" | "about" => Security::Secure,
        "http" | "ws" => Security::Insecure,
        _ => Security::Unknown,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hard_blocked_schemes() {
        for u in ["javascript:alert(1)", "vbscript:x", "file:///etc/passwd", "FILE:///etc/passwd"] {
            assert!(is_blocked_nav(u), "{u}");
            assert_eq!(sanitize_nav_url(u), "about:blank");
        }
    }

    #[test]
    fn external_protocols_blocked() {
        for u in ["mailto:a@b.c", "tel:+123", "magnet:?xt=urn:btih:x", "spotify:track:1"] {
            assert!(is_blocked_nav(u), "{u}");
            assert!(is_external_protocol(u), "{u}");
        }
        assert!(!is_external_protocol("https://example.com/"));
    }

    #[test]
    fn malformed_is_blocked() {
        assert!(is_blocked_nav("http://exa mple.com"));
        assert!(is_blocked_nav(""));
        assert!(is_blocked_nav("://nope"));
    }

    #[test]
    fn internal_assets_blocked_unknown_pages_allowed() {
        assert!(is_blocked_nav("feverdream://internal/assets/logo.svg"));
        assert!(!is_blocked_nav("feverdream://settings"));
        assert!(!is_blocked_nav("feverdream://unknown-page"));
        assert!(!is_blocked_nav("feverdream://")); // empty host → page "", matches TS
    }

    #[test]
    fn web_schemes_allowed() {
        for u in ["https://example.com/", "http://example.com/", "data:text/plain,hi", "blob:https://example.com/1"] {
            assert!(!is_blocked_nav(u), "{u}");
            assert_eq!(sanitize_nav_url(u), u);
        }
    }

    #[test]
    fn security_classification() {
        assert_eq!(security_for_url("https://example.com/"), Security::Secure);
        assert_eq!(security_for_url("http://example.com/"), Security::Insecure);
        assert_eq!(security_for_url("wss://example.com/"), Security::Secure);
        assert_eq!(security_for_url("about:blank"), Security::Secure);
        assert_eq!(security_for_url("feverdream://settings"), Security::Internal);
        assert_eq!(security_for_url("feverdream://unknown"), Security::Unknown);
        assert_eq!(security_for_url("data:text/plain,hi"), Security::Unknown);
        assert_eq!(security_for_url(""), Security::Unknown);
        assert_eq!(security_for_url("garbage"), Security::Unknown);
    }

    #[test]
    fn internal_url_parsing() {
        assert_eq!(parse_internal_url("feverdream://settings"), Some(InternalUrl { page: "settings".into(), is_asset: false }));
        assert_eq!(parse_internal_url("feverdream://internal/assets/app.js"), Some(InternalUrl { page: String::new(), is_asset: true }));
        assert_eq!(parse_internal_url("https://example.com/"), None);
    }
}
