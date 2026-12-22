//! Canonical URL keys and text helpers ported from `history.ts`,
//! `bookmarks.ts`, and `sidebar.ts`. Keys canonicalize scheme/host case
//! and drop default ports via the URL parser, preserving path/query/hash.

/// Port of `historyKey` / `bookmarkKey`: `protocol//host + path + query +
/// hash` for http(s) URLs only.
pub fn canonical_url_key(raw: &str) -> Option<String> {
    let u = url::Url::parse(raw.trim()).ok()?;
    if u.scheme() != "http" && u.scheme() != "https" { return None; }
    let host = u.host_str().unwrap_or_default().to_ascii_lowercase();
    // Url::port() is None for the scheme's default port and Some(p) otherwise,
    // so `:443` on http and `:80` on https are preserved (matching WHATWG
    // `u.host` in the TS fallback), while true defaults are dropped.
    let port = match u.port() {
        Some(p) => format!(":{p}"),
        None => String::new(),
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

/// Port of `slugify`: Unicode lowercase first (so `İ` expands to `i` +
/// combining dot, matching JS `toLowerCase()`), then ASCII-alphanumeric
/// runs separated by single dashes.
pub fn slugify(name: &str) -> String {
    let mut out = String::new();
    let mut pending_dash = false;
    for c in name.to_lowercase().chars() {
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
        let Some(semi) = tail.find(';') else { rest = &rest[amp..]; break };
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
    fn decode_entity_numeric_boundaries() {
        assert_eq!(decode_entities("&#0;"), "&#0;"); // code 0 rejected
        assert_eq!(decode_entities("&#x0;"), "&#x0;");
        assert_eq!(decode_entities("&#xD800;"), "&#xD800;"); // surrogate rejected
        assert_eq!(decode_entities("&#x110000;"), "&#x110000;"); // one over max
        assert_eq!(decode_entities("&#1114112;"), "&#1114112;"); // 0x110000 decimal
        assert_eq!(decode_entities("&#1114111;"), "\u{10FFFF}"); // max valid
        assert_eq!(decode_entities("&#1;"), "\u{1}"); // minimum valid
        assert_eq!(decode_entities("&unknown;"), "&unknown;"); // unknown preserved
        assert_eq!(decode_entities("a & b"), "a & b"); // missing ';'
        assert_eq!(decode_entities("&LT;"), "<"); // case-insensitive named
        assert_eq!(decode_entities("&#X41;"), "A"); // uppercase hex prefix
    }

    #[test]
    fn canonical_key_idna_and_host_parity_with_ts_oracle() {
        // Golden table from the TS historyKey/bookmarkKey (WHATWG URL) over
        // non-ASCII hosts, punycode, trailing dots, userinfo, IPv4/IPv6
        // forms, and percent-encoding.
        let cases: &[(&str, Option<&str>)] = &[
            ("https://münchen.de/", Some("https://xn--mnchen-3ya.de/")),
            ("https://faß.de/", Some("https://xn--fa-hia.de/")),
            ("https://xn--mnchen-3ya.de/", Some("https://xn--mnchen-3ya.de/")),
            ("https://EXAMPLE.com/", Some("https://example.com/")),
            ("https://example.com./", Some("https://example.com./")),
            ("https://example.com../", Some("https://example.com../")),
            ("https://user:pass@münchen.de:443/", Some("https://xn--mnchen-3ya.de/")),
            ("https://m%C3%BCnchen.de/", Some("https://xn--mnchen-3ya.de/")),
            ("https://bücher.example/", Some("https://xn--bcher-kva.example/")),
            ("https://例子.测试/", Some("https://xn--fsqu00a.xn--0zwm56d/")),
            ("https://xn--fsq.xn--j6w193g/", Some("https://xn--fsq.xn--j6w193g/")),
            ("https://127.0.0.1/", Some("https://127.0.0.1/")),
            ("https://[::1]/", Some("https://[::1]/")),
            ("https://[2001:db8::1]:8080/", Some("https://[2001:db8::1]:8080/")),
            ("https://example.com/%41%42", Some("https://example.com/%41%42")),
            ("https://example.com/üñïçødé", Some("https://example.com/%C3%BC%C3%B1%C3%AF%C3%A7%C3%B8d%C3%A9")),
            ("https://example.com/?q=ü", Some("https://example.com/?q=%C3%BC")),
            ("https://example.com:443/", Some("https://example.com/")),
            ("http://example.com:443/", Some("http://example.com:443/")),
            ("https://0x7f.1/", Some("https://127.0.0.1/")),
            ("https://0177.0.0.1/", Some("https://127.0.0.1/")),
            ("https://256.1.1.1/", None),
            ("https://example.com:0/", Some("https://example.com:0/")),
            ("  https://example.com/  ", Some("https://example.com/")),
            ("HTTPS://EXAMPLE.COM/Path?Q=1#Frag", Some("https://example.com/Path?Q=1#Frag")),
        ];
        for (input, expected) in cases {
            assert_eq!(history_key(input), expected.map(str::to_string), "input {input:?}");
        }
    }

    #[test]
    fn canonical_key_default_port_edges() {
        assert_eq!(history_key("http://example.com:443/"), Some("http://example.com:443/".into())); // non-default for http
        assert_eq!(history_key("https://example.com:80/"), Some("https://example.com:80/".into())); // non-default for https
        assert_eq!(history_key("http://example.com:0/"), Some("http://example.com:0/".into())); // port 0 is kept (WHATWG)
        assert_eq!(history_key("http://example.com:65536/"), None); // out of range -> parse rejects
        assert_eq!(history_key("  https://example.com/a  "), Some("https://example.com/a".into())); // trimmed
        assert_eq!(history_key("http://user:pass@example.com/"), Some("http://example.com/".into())); // credentials dropped
        assert_eq!(slugify("café au lait"), "caf-au-lait"); // non-ASCII separator
        assert_eq!(slugify("a"), "a");
    }

    #[test]
    fn decode_entities_parity_with_ts_oracle() {
        // Golden table generated from the TS decodeEntities implementation
        // (post surrogate-range fix) over a fixed corpus: numeric boundaries
        // 0/1/55295/55296/57343/57344/0x10FFFF/0x110000/u32::MAX, named
        // entities, case variants, and malformed inputs.
        let cases: &[(&str, &str)] = &[
            ("&#0;", "&#0;"), ("&#x0;", "&#x0;"),
            ("&#1;", "\u{1}"), ("&#x1;", "\u{1}"),
            ("&#9;", "\t"), ("&#x9;", "\t"),
            ("&#32;", " "), ("&#x20;", " "),
            ("&#39;", "'"), ("&#x27;", "'"),
            ("&#65;", "A"), ("&#x41;", "A"),
            ("&#96;", "`"), ("&#x60;", "`"),
            ("&#97;", "a"), ("&#x61;", "a"),
            ("&#128512;", "\u{1F600}"), ("&#x1f600;", "\u{1F600}"),
            ("&#55295;", "\u{d7ff}"), ("&#xd7ff;", "\u{d7ff}"),
            ("&#55296;", "&#55296;"), ("&#xd800;", "&#xd800;"),
            ("&#57343;", "&#57343;"), ("&#xdfff;", "&#xdfff;"),
            ("&#57344;", "\u{e000}"), ("&#xe000;", "\u{e000}"),
            ("&#65535;", "\u{ffff}"), ("&#xffff;", "\u{ffff}"),
            ("&#1114111;", "\u{10ffff}"), ("&#x10ffff;", "\u{10ffff}"),
            ("&#1114112;", "&#1114112;"), ("&#x110000;", "&#x110000;"),
            ("&#4294967295;", "&#4294967295;"), ("&#x100000000;", "&#x100000000;"),
            ("&quot;", "\""), ("&apos;", "'"), ("&lt;", "<"), ("&gt;", ">"),
            ("&amp;", "&"), ("&LT;", "<"), ("&AMP;", "&"),
            ("&unknown;", "&unknown;"), ("&;", "&;"),
            ("&amp;lt;", "&lt;"), ("a & b", "a & b"), ("x&#65y", "x&#65y"),
            ("&#;", "&#;"), ("&#x;", "&#x;"), ("&#X41;", "A"),
            ("&# 65;", "&# 65;"), ("&lt;tag&gt;", "<tag>"),
        ];
        for (input, expected) in cases {
            assert_eq!(decode_entities(input), *expected, "input {input:?}");
        }
    }

    #[test]
    fn canonical_url_key_matches_shortcuts_add_oracle() {
        // Golden table from ShortcutsRepo.add's inline canonicalization
        // (apps/desktop/src/main/shortcuts.ts:65-68): protocol//host +
        // pathname + search + hash, throwing on non-http(s) or unparseable
        // input. Rust returns None for the THROW cases.
        let cases: &[(&str, &str)] = &[
            ("https://example.com", "https://example.com/"),
            ("HTTPS://EXAMPLE.com:443/", "https://example.com/"),
            ("https://example.com:443", "https://example.com/"),
            ("https://example.com:80/", "https://example.com:80/"),
            ("http://example.com:443/", "http://example.com:443/"),
            ("https://example.com:8080/a?x=1#h", "https://example.com:8080/a?x=1#h"),
            ("https://user:pass@example.com/", "https://example.com/"),
            ("https://@example.com/", "https://example.com/"),
            ("https://example.com./", "https://example.com./"),
            ("https://münchen.de/", "https://xn--mnchen-3ya.de/"),
            ("https://faß.de/", "https://xn--fa-hia.de/"),
            ("https://example.com%2f@evil.com/", "https://evil.com/"),
            ("https://example.com:0/", "https://example.com:0/"),
            ("https://example.com:65536/", "THROW"),
            ("https://example.com:65535/", "https://example.com:65535/"),
            ("https://example.com:/", "https://example.com/"),
            ("http://[::1]:8080/", "http://[::1]:8080/"),
            ("https://[::1]/", "https://[::1]/"),
            ("https://example.com\\path", "https://example.com/path"),
            ("https://example.com/a b", "https://example.com/a%20b"),
            ("https://example.com/a%20b", "https://example.com/a%20b"),
            ("feverdream://settings", "THROW"),
            ("javascript:alert(1)", "THROW"),
            ("not a url", "THROW"),
            ("", "THROW"),
            ("   ", "THROW"),
            ("https://", "THROW"),
            ("https://example.com:44a/", "THROW"),
            ("http://example.com", "http://example.com/"),
            ("https://example.com//", "https://example.com//"),
        ];
        for (input, expected) in cases {
            let got = canonical_url_key(input);
            if *expected == "THROW" {
                assert_eq!(got, None, "canonical_url_key {input:?} should be None");
            } else {
                assert_eq!(got.as_deref(), Some(*expected), "canonical_url_key {input:?}");
            }
        }
    }

    #[test]
    fn clean_sidebar_url_matches_ts_oracle() {
        // Golden table from apps/desktop/src/main/sidebar.ts cleanSidebarUrl
        // over boundary inputs: default/non-default ports, userinfo,
        // percent-encoded hosts, IPv6, IDNA, backslashes, missing slashes.
        let cases: &[(&str, &str)] = &[
            ("https://example.com", "https://example.com/"),
            ("https://example.com/", "https://example.com/"),
            ("http://example.com:80/", "http://example.com/"),
            ("https://example.com:443/", "https://example.com/"),
            ("https://example.com:8080/a?x=1#h", "https://example.com:8080/a?x=1#h"),
            ("HTTPS://User:pass@Example.COM:443/a?x=1#h", "https://example.com/a?x=1#h"),
            ("  http://ex.example/  ", "http://ex.example/"),
            ("https://example.com:0/", "https://example.com:0/"),
            ("https://example.com:65536/", ""),
            ("https://example.com:65535/", "https://example.com:65535/"),
            ("https://example.com:/", "https://example.com/"),
            ("https://example.com@evil.com/", "https://evil.com/"),
            ("https://example.com%2f@evil.com/", "https://evil.com/"),
            ("https://%65xample.com/", "https://example.com/"),
            ("https://user:pass@example.com/", "https://example.com/"),
            ("https://@example.com/", "https://example.com/"),
            ("https://example.com./", "https://example.com./"),
            ("https://example.com//", "https://example.com//"),
            ("https://example.com/a b", "https://example.com/a%20b"),
            ("https://example.com/a%20b", "https://example.com/a%20b"),
            ("http://[::1]:8080/", "http://[::1]:8080/"),
            ("https://[::1]/", "https://[::1]/"),
            ("https://münchen.de/", "https://xn--mnchen-3ya.de/"),
            ("https://faß.de/", "https://xn--fa-hia.de/"),
            ("feverdream://settings", ""),
            ("file:///etc/passwd", ""),
            ("javascript:alert(1)", ""),
            ("https://", ""),
            ("https:/example.com", ""),
            ("https:example.com", ""),
            ("http://", ""),
            ("https://example.com:443", "https://example.com/"),
            ("https://example.com:44a/", ""),
            ("https://example.com/?a=1&b=2#frag?x", "https://example.com/?a=1&b=2#frag?x"),
            ("", ""),
            ("   ", ""),
            // TS-only guard: cleanSidebarUrl(42) -> '' (non-string input; Rust takes &str),
            // TS-only guard: cleanSidebarUrl(None) -> '' (non-string input; Rust takes &str),
            // TS-only guard: cleanSidebarUrl(None) -> '' (non-string input; Rust takes &str),
            ("https://example.com\\path", "https://example.com/path"),
            ("https://example.com\u{1}bad", ""),
        ];
        for (input, expected) in cases {
            assert_eq!(clean_sidebar_url(input), *expected, "clean_sidebar_url {input:?}");
        }
    }

    #[test]
    fn slugify_and_escape_html_parity_with_ts_oracle() {
        // Golden tables generated from the TS implementations in
        // apps/desktop/src/main/sidebar.ts (slugify) and bookmarks.ts
        // (escapeHtml) over a fixed corpus incl. leading/trailing separators,
        // non-ASCII, control chars, and pre-escaped text.
        let slug_cases: &[(&str, &str)] = &[
            ("Hello World!", "hello-world"),
            ("  Hello World!  ", "hello-world"),
            ("---", "app"),
            ("", "app"),
            ("   ", "app"),
            ("a", "a"),
            ("café au lait", "caf-au-lait"),
            ("Café", "caf"),
            ("naïve façade", "na-ve-fa-ade"),
            ("a--b", "a-b"),
            ("--a--", "a"),
            ("a_b", "a-b"),
            ("a.b", "a-b"),
            ("123", "123"),
            ("3.14", "3-14"),
            ("hello_world-foo", "hello-world-foo"),
            ("Émile Zola", "mile-zola"),
            ("🎉 party", "party"),
            ("party 🎉", "party"),
            ("a\tb", "a-b"),
            ("a\nb", "a-b"),
            ("a\u{0}b", "a-b"),
            ("UPPER CASE", "upper-case"),
            ("a/b/c", "a-b-c"),
            ("x@y.z", "x-y-z"),
            ("ßeta", "eta"),
            ("İstanbul", "i-stanbul"),
            ("ﬀ ligature", "ligature"),
            ("hello world!!!", "hello-world"),
            ("!!!hello!!!", "hello"),
            ("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"),
            ("tab\tand\nnewline", "tab-and-newline"),
        ];
        for (input, expected) in slug_cases {
            assert_eq!(slugify(input), *expected, "slugify {input:?}");
        }
        let escape_cases: &[(&str, &str)] = &[
            ("<a & \"b\">", "&lt;a &amp; &quot;b&quot;&gt;"),
            ("it's", "it&#39;s"),
            ("&amp;", "&amp;amp;"),
            ("&lt;", "&amp;lt;"),
            ("plain", "plain"),
            ("", ""),
            ("<script>alert(1)</script>", "&lt;script&gt;alert(1)&lt;/script&gt;"),
            ("a>b<c", "a&gt;b&lt;c"),
            ("'\"&<>", "&#39;&quot;&amp;&lt;&gt;"),
            ("line1\nline2", "line1\nline2"),
            ("🎉", "🎉"),
            ("&quot;already&quot;", "&amp;quot;already&amp;quot;"),
        ];
        for (input, expected) in escape_cases {
            assert_eq!(escape_html(input), *expected, "escape_html {input:?}");
        }
    }

    #[test]
    fn escape_decode_roundtrip_seed293() {
        // LCG seed 293 over alphabet incl. specials; decode(escape(x)) == x
        // because escape encodes every & first, so decode sees one pass.
        let mut state: u64 = 293;
        let mut next = move || {
            state = state.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            ((state >> 33) as u32 % 9) as usize
        };
        let alpha = ['a', 'B', ' ', '&', '<', '>', '"', '\'', '/'];
        for _ in 0..40 {
            let len = next() % 12;
            let s: String = (0..len).map(|_| alpha[next() % 9]).collect();
            assert_eq!(decode_entities(&escape_html(&s)), s, "roundtrip {s:?}");
            // escape is injective on single chars
            for c in alpha {
                assert_eq!(decode_entities(&escape_html(&c.to_string())), c.to_string());
            }
        }
        // Pre-escaped input double-escapes (escape does not skip entities).
        assert_eq!(escape_html("&lt;"), "&amp;lt;");
        assert_eq!(decode_entities(escape_html("&lt;").as_str()), "&lt;");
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
