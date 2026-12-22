//! Canonical URL keys and text helpers ported from `history.ts`,
//! `bookmarks.ts`, and `sidebar.ts`. Keys canonicalize scheme/host case
//! and drop default ports via the URL parser, preserving path/query/hash.

/// Port of `historyKey` / `bookmarkKey`: `protocol//host + path + query +
/// hash` for http(s) URLs only.
pub fn canonical_url_key(raw: &str) -> Option<String> {
    let u = url::Url::parse(raw.trim()).ok()?;
    if u.scheme() != "http" && u.scheme() != "https" { return None; }
    let host = u.host_str().unwrap_or_default().to_ascii_lowercase();
    let port = match u.port() {
        Some(p) if p != 80 && p != 443 => format!(":{p}"),
        _ => String::new(),
    };
    let mut out = format!("{}://{host}{port}{}", u.scheme(), u.path());
    if let Some(q) = u.query() { out.push('?'); out.push_str(q); }
    if let Some(f) = u.fragment() { out.push('#'); out.push_str(f); }
    Some(out)
}

/// Port of `historyKey` (alias, kept for call-site parity).
pub fn history_key(raw: &str) -> Option<String> { canonical_url_key(raw) }

/// Port of `bookmarkKey` (alias, kept for call-site parity).
pub fn bookmark_key(raw: &str) -> Option<String> { canonical_url_key(raw) }

/// Port of `isRecordableUrl`: http(s) only; internal pages excluded.
pub fn is_recordable_url(raw: &str) -> bool {
    let url = raw.trim();
    if url.is_empty() { return false; }
    let Ok(parsed) = url::Url::parse(url) else { return false };
    if parsed.scheme() != "http" && parsed.scheme() != "https" { return false; }
    !url.to_ascii_lowercase().starts_with("feverdream:")
}

/// Port of `cleanSidebarUrl`: http(s) only, canonicalized.
pub fn clean_sidebar_url(url: &str) -> String {
    let trimmed = url.trim();
    let lower = trimmed.to_ascii_lowercase();
    if !lower.starts_with("http://") && !lower.starts_with("https://") { return String::new(); }
    canonical_url_key(trimmed).unwrap_or_default()
}

/// Port of `slugify`.
pub fn slugify(name: &str) -> String {
    let mut out = String::new();
    let mut pending_dash = false;
    for c in name.to_ascii_lowercase().chars() {
        if c.is_ascii_alphanumeric() {
            out.push(c);
            pending_dash = false;
        } else if !out.is_empty() && !pending_dash {
            out.push('-');
            pending_dash = true;
        }
    }
    let out = out.trim_end_matches('-').to_string();
    if out.is_empty() { "app".to_string() } else { out }
}

/// Port of `escapeHtml`.
pub fn escape_html(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            c => out.push(c),
        }
    }
    out
}

/// Port of `decodeEntities`: single pass, so `&amp;lt;` becomes the
/// literal `&lt;`, never `<`.
pub fn decode_entities(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(amp) = rest.find('&') {
        out.push_str(&rest[..amp]);
        let tail = &rest[amp + 1..];
        let Some(semi) = tail.find(';') else { out.push_str(&rest[amp..]); break };
        let entity = &tail[..semi];
        match decode_entity(entity) {
            Some(decoded) => { out.push_str(&decoded); rest = &tail[semi + 1..]; }
            None => { out.push('&'); rest = tail; }
        }
    }
    out.push_str(rest);
    out
}

fn decode_entity(entity: &str) -> Option<String> {
    let lower = entity.to_ascii_lowercase();
    match lower.as_str() {
        "quot" => Some("\"".into()),
        "apos" | "#39" | "#x27" => Some("'".into()),
        "lt" => Some("<".into()),
        "gt" => Some(">".into()),
        "amp" => Some("&".into()),
        _ => {
            let code = if let Some(hex) = lower.strip_prefix("#x") {
                u32::from_str_radix(hex, 16).ok()?
            } else if let Some(dec) = lower.strip_prefix('#') {
                dec.parse::<u32>().ok()?
            } else { return None };
            if (1..=0x10_ffff).contains(&code) { char::from_u32(code).map(|c| c.to_string()) } else { None }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canonical_keys() {
        assert_eq!(history_key("HTTPS://Example.COM:443/path?x=1#frag"), Some("https://example.com/path?x=1#frag".into()));
        assert_eq!(bookmark_key("http://example.com:80/"), Some("http://example.com/".into()));
        assert_eq!(history_key("http://example.com:8080/"), Some("http://example.com:8080/".into()));
        assert_eq!(history_key("feverdream://settings"), None);
        assert_eq!(history_key("garbage"), None);
    }

    #[test]
    fn recordable_and_sidebar() {
        assert!(is_recordable_url("https://example.com/"));
        assert!(!is_recordable_url("feverdream://settings"));
        assert!(!is_recordable_url(""));
        assert_eq!(clean_sidebar_url("HTTPS://Example.COM:443/app"), "https://example.com/app");
        assert_eq!(clean_sidebar_url("ftp://example.com/"), "");
    }

    #[test]
    fn slugs_and_html() {
        assert_eq!(slugify("  Hello World!  "), "hello-world");
        assert_eq!(slugify("---"), "app");
        assert_eq!(escape_html("<a & \"b\">"), "&lt;a &amp; &quot;b&quot;&gt;");
        assert_eq!(decode_entities("&amp;lt;"), "&lt;"); // single pass
        assert_eq!(decode_entities("&lt;tag&gt; &quot;x&quot; &#39;"), "<tag> \"x\" '");
        assert_eq!(decode_entities("&#x41;&#66;"), "AB");
    }
}
