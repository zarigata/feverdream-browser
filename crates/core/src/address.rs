//! Omnibox address classification ported from `apps/desktop/src/shared/url.ts`:
//! `hasScheme`, `validAuthority`, `looksLikeUrl`, `validPort`, `validIPv4`.
//! Pure; no search-engine data (that stays in TypeScript for now).

const MAX_PORT: u32 = 65535;

fn is_decimal_digits(s: &str) -> bool { !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()) }

/// Port of `validPort`: decimal-only port in 1..=65535 after a colon.
pub fn valid_port(value: &str) -> bool {
    let Some(idx) = value.find(':') else { return true };
    if has_scheme(value) { return true; } // scheme colon, not a port
    let raw = value[idx + 1..].split(['/', '?', '#']).next().unwrap_or("");
    is_decimal_digits(raw) && raw.parse::<u32>().is_ok_and(|p| (1..=MAX_PORT).contains(&p))
}

/// Port of `validIPv4`: dotted quad, each octet 0-255, decimal only.
pub fn valid_ipv4(value: &str) -> bool {
    let host = value.split([':', '/']).next().unwrap_or("");
    let parts: Vec<&str> = host.split('.').collect();
    parts.len() == 4 && parts.iter().all(|p| p.len() <= 3 && is_decimal_digits(p) && p.parse::<u32>().is_ok_and(|n| n <= 255))
}

const BARE_TLD: &[&str] = &[
    "co.uk", "com.br", "com.au", "co.jp", "com.mx", "co.in",
    "org.uk", "net.au", "com.ar", "com.tr",
];

fn is_bare_tld(value: &str) -> bool {
    BARE_TLD.contains(&value.split([':', '/']).next().unwrap_or("").to_ascii_lowercase().as_str())
}

/// Port of `hasScheme`: scheme grammar, but dotted prefixes (host:port)
/// and digit-prefixed remainders are not schemes.
pub fn has_scheme(value: &str) -> bool {
    let Some(idx) = value.find(':') else { return false };
    let prefix = &value[..idx];
    let mut chars = prefix.chars();
    if !matches!(chars.next(), Some(c) if c.is_ascii_alphabetic()) { return false; }
    if !chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.')) { return false; }
    if prefix.contains('.') { return false; }
    let rest = &value[idx + 1..];
    let first_segment = rest.split(['/', '?', '#']).next().unwrap_or(rest);
    !(is_decimal_digits(first_segment) && !first_segment.is_empty())
}

fn port_ok(host: &str) -> bool {
    let Some(idx) = host.find(':') else { return true };
    let raw = host[idx + 1..].split(['/', '?', '#']).next().unwrap_or("");
    is_decimal_digits(raw) && raw.parse::<u32>().is_ok_and(|p| (1..=MAX_PORT).contains(&p))
}

/// Port of `validAuthority`: checks ports and IPv4 octets for `scheme://`
/// URLs; opaque schemes (mailto:) pass.
pub fn valid_authority(value: &str) -> bool {
    let Some(scheme_end) = value.find("://") else { return true };
    let scheme = &value[..scheme_end];
    if scheme.is_empty() || !scheme.chars().next().is_some_and(|c| c.is_ascii_alphabetic())
        || !scheme.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.')) {
        return true; // not a scheme:// URL
    }
    let authority = value[scheme_end + 3..].split(['/', '?', '#']).next().unwrap_or("");
    let authority = match authority.rfind('@') {
        Some(at) => &authority[at + 1..],
        None => authority,
    };
    if let Some(rest) = authority.strip_prefix('[') {
        let Some(end) = rest.find(']') else { return false };
        let after = &rest[end + 1..];
        return after.is_empty() || (after.starts_with(':') && port_ok(&format!("[{after}")));
    }
    let looks_ipv4 = {
        let host = authority.split(':').next().unwrap_or("");
        let parts: Vec<&str> = host.split('.').collect();
        parts.len() == 4 && parts.iter().all(|p| !p.is_empty() && p.len() <= 3 && p.bytes().all(|b| b.is_ascii_digit()))
    };
    port_ok(authority) && (!looks_ipv4 || valid_ipv4(authority))
}

const KNOWN_SCHEMES: &[&str] = &[
    "https", "http", "file", "about", "data", "view-source", "feverdream",
    "mailto", "tel", "sms", "magnet", "webcal", "irc", "ircs", "spotify",
    "steam", "discord", "slack",
];

/// Port of `looksLikeUrl`.
pub fn looks_like_url(input: &str) -> bool {
    let value = input.trim();
    if value.is_empty() { return false; }
    if has_scheme(value) {
        let rest = &value[value.find(':').unwrap() + 1..];
        let first_segment = rest.split(['/', '?', '#']).next().unwrap_or(rest);
        let numeric_rest = is_decimal_digits(first_segment);
        let scheme = value[..value.find(':').unwrap()].to_ascii_lowercase();
        if !numeric_rest && !KNOWN_SCHEMES.contains(&scheme.as_str()) { return false; }
        if value.to_ascii_lowercase().starts_with("http://") || value.to_ascii_lowercase().starts_with("https://") {
            if !valid_authority(value) { return false; }
        }
        return !value.chars().any(char::is_whitespace);
    }
    if value.chars().any(char::is_whitespace) { return false; }
    // IPv4-like: four dotted decimal groups (then octet/port checks).
    let host_part = value.split(['/', '?', '#']).next().unwrap_or(value);
    let host_only = host_part.split(':').next().unwrap_or(host_part);
    let groups: Vec<&str> = host_only.split('.').collect();
    if groups.len() == 4 && groups.iter().all(|g| !g.is_empty() && g.len() <= 3 && g.bytes().all(|b| b.is_ascii_digit())) {
        return valid_ipv4(value) && valid_port(value);
    }
    if host_only.eq_ignore_ascii_case("localhost") { return valid_port(value); }
    // host-like / single-word domain: TS HOSTLIKE_RE / SINGLE_WORD_DOMAIN_RE
    // require every label to start and end alphanumeric, contain only
    // alphanumerics or interior hyphens, and the TLD to be >= 2 letters.
    // The earlier version only checked the TLD, accepting `exa_mple.com`,
    // `-example.com`, `example-.com` and `a..com`.
    let labels: Vec<&str> = host_only.split('.').collect();
    // TS has two regexes: HOSTLIKE_RE (multi-label) requires every label to
    // start and end alphanumeric; SINGLE_WORD_DOMAIN_RE (exactly one dot)
    // allows a trailing hyphen in the first label.
    let label_ok = |l: &str, strict_end: bool| {
        !l.is_empty()
            && l.as_bytes().first().is_some_and(u8::is_ascii_alphanumeric)
            && (!strict_end || l.as_bytes().last().is_some_and(u8::is_ascii_alphanumeric))
            && l.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
    };
    if labels.len() >= 2
        && labels[..labels.len() - 1].iter().all(|l| label_ok(l, labels.len() > 2))
        && labels.last().is_some_and(|tld| tld.len() >= 2 && tld.bytes().all(|b| b.is_ascii_alphabetic()))
        && !is_bare_tld(value)
    {
        return valid_port(value);
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn address_parity_with_ts_oracle() {
        let looks_like_url_cases: &[(&str, bool)] = &[
            ("example.com", true),
            ("example.com:8080", true),
            ("example.com:0", false),
            ("example.com:65535", true),
            ("example.com:65536", false),
            ("example.com:99999", false),
            ("münchen.de", false),
            ("faß.de", false),
            ("bücher.example", false),
            ("例子.测试", false),
            ("xn--mnchen-3ya.de", true),
            ("EXAMPLE.COM", true),
            ("example-.com", true),
            ("-example.com", false),
            ("exa_mple.com", false),
            ("a..com", false),
            ("a.b", false),
            ("a.bc", true),
            ("localhost", true),
            ("localhost:3000", true),
            ("localhost:abc", false),
            ("127.0.0.1", true),
            ("127.0.0.1:8080", true),
            ("256.1.1.1", false),
            ("01.2.3.4", true),
            ("1.2.3", false),
            ("1.2.3.4.5", false),
            ("co.uk", false),
            ("com.br", false),
            ("https://example.com/", true),
            ("https://example.com:99999/", false),
            ("https://256.1.1.1/", false),
            ("https://[::1]:8080/", true),
            ("https://[::1]:0/", false),
            ("https://[::1/", false),
            ("mailto:a@b.c", true),
            ("unknown:foo", false),
            ("unknown:123", false),
            ("file:///tmp/x", true),
            ("view-source:https://x.com/", true),
            ("hello world", false),
            ("", false),
            ("  example.com  ", true),
            ("example.com/path", true),
            ("example.com/path?q=1", true),
            ("sub.example.co.uk", true),
            ("a-b.example.com", true),
            ("a-.example.com", false),
            ("example.com:8080/path", true),
            ("example.com:", false),
            ("example.com:-1", false),
            ("example.com:+80", false),
            ("example.com: 80", false),
            ("example.com:080", true),
            ("0.0.0.0", true),
            ("255.255.255.255", true),
        ];
        for (input, expected) in looks_like_url_cases {
            assert_eq!(looks_like_url(input), *expected, "input {input:?}");
        }
        let valid_port_cases: &[(&str, bool)] = &[
            ("example.com", true),
            ("example.com:8080", true),
            ("example.com:0", false),
            ("example.com:65535", true),
            ("example.com:65536", false),
            ("example.com:99999", false),
            ("münchen.de", true),
            ("faß.de", true),
            ("bücher.example", true),
            ("例子.测试", true),
            ("xn--mnchen-3ya.de", true),
            ("EXAMPLE.COM", true),
            ("example-.com", true),
            ("-example.com", true),
            ("exa_mple.com", true),
            ("a..com", true),
            ("a.b", true),
            ("a.bc", true),
            ("localhost", true),
            ("localhost:3000", true),
            ("localhost:abc", true),
            ("127.0.0.1", true),
            ("127.0.0.1:8080", true),
            ("256.1.1.1", true),
            ("01.2.3.4", true),
            ("1.2.3", true),
            ("1.2.3.4.5", true),
            ("co.uk", true),
            ("com.br", true),
            ("https://example.com/", true),
            ("https://example.com:99999/", true),
            ("https://256.1.1.1/", true),
            ("https://[::1]:8080/", true),
            ("https://[::1]:0/", true),
            ("https://[::1/", true),
            ("mailto:a@b.c", true),
            ("unknown:foo", true),
            ("unknown:123", true),
            ("file:///tmp/x", true),
            ("view-source:https://x.com/", true),
            ("hello world", true),
            ("", true),
            ("  example.com  ", true),
            ("example.com/path", true),
            ("example.com/path?q=1", true),
            ("sub.example.co.uk", true),
            ("a-b.example.com", true),
            ("a-.example.com", true),
            ("example.com:8080/path", true),
            ("example.com:", false),
            ("example.com:-1", false),
            ("example.com:+80", false),
            ("example.com: 80", false),
            ("example.com:080", true),
            ("0.0.0.0", true),
            ("255.255.255.255", true),
        ];
        for (input, expected) in valid_port_cases {
            assert_eq!(valid_port(input), *expected, "input {input:?}");
        }
        let valid_ipv4_cases: &[(&str, bool)] = &[
            ("example.com", false),
            ("example.com:8080", false),
            ("example.com:0", false),
            ("example.com:65535", false),
            ("example.com:65536", false),
            ("example.com:99999", false),
            ("münchen.de", false),
            ("faß.de", false),
            ("bücher.example", false),
            ("例子.测试", false),
            ("xn--mnchen-3ya.de", false),
            ("EXAMPLE.COM", false),
            ("example-.com", false),
            ("-example.com", false),
            ("exa_mple.com", false),
            ("a..com", false),
            ("a.b", false),
            ("a.bc", false),
            ("localhost", false),
            ("localhost:3000", false),
            ("localhost:abc", false),
            ("127.0.0.1", true),
            ("127.0.0.1:8080", true),
            ("256.1.1.1", false),
            ("01.2.3.4", true),
            ("1.2.3", false),
            ("1.2.3.4.5", false),
            ("co.uk", false),
            ("com.br", false),
            ("https://example.com/", false),
            ("https://example.com:99999/", false),
            ("https://256.1.1.1/", false),
            ("https://[::1]:8080/", false),
            ("https://[::1]:0/", false),
            ("https://[::1/", false),
            ("mailto:a@b.c", false),
            ("unknown:foo", false),
            ("unknown:123", false),
            ("file:///tmp/x", false),
            ("view-source:https://x.com/", false),
            ("hello world", false),
            ("", false),
            ("  example.com  ", false),
            ("example.com/path", false),
            ("example.com/path?q=1", false),
            ("sub.example.co.uk", false),
            ("a-b.example.com", false),
            ("a-.example.com", false),
            ("example.com:8080/path", false),
            ("example.com:", false),
            ("example.com:-1", false),
            ("example.com:+80", false),
            ("example.com: 80", false),
            ("example.com:080", false),
            ("0.0.0.0", true),
            ("255.255.255.255", true),
        ];
        for (input, expected) in valid_ipv4_cases {
            assert_eq!(valid_ipv4(input), *expected, "input {input:?}");
        }
        let valid_authority_cases: &[(&str, bool)] = &[
            ("example.com", true),
            ("example.com:8080", true),
            ("example.com:0", true),
            ("example.com:65535", true),
            ("example.com:65536", true),
            ("example.com:99999", true),
            ("münchen.de", true),
            ("faß.de", true),
            ("bücher.example", true),
            ("例子.测试", true),
            ("xn--mnchen-3ya.de", true),
            ("EXAMPLE.COM", true),
            ("example-.com", true),
            ("-example.com", true),
            ("exa_mple.com", true),
            ("a..com", true),
            ("a.b", true),
            ("a.bc", true),
            ("localhost", true),
            ("localhost:3000", true),
            ("localhost:abc", true),
            ("127.0.0.1", true),
            ("127.0.0.1:8080", true),
            ("256.1.1.1", true),
            ("01.2.3.4", true),
            ("1.2.3", true),
            ("1.2.3.4.5", true),
            ("co.uk", true),
            ("com.br", true),
            ("https://example.com/", true),
            ("https://example.com:99999/", false),
            ("https://256.1.1.1/", false),
            ("https://[::1]:8080/", true),
            ("https://[::1]:0/", false),
            ("https://[::1/", false),
            ("mailto:a@b.c", true),
            ("unknown:foo", true),
            ("unknown:123", true),
            ("file:///tmp/x", true),
            ("view-source:https://x.com/", true),
            ("hello world", true),
            ("", true),
            ("  example.com  ", true),
            ("example.com/path", true),
            ("example.com/path?q=1", true),
            ("sub.example.co.uk", true),
            ("a-b.example.com", true),
            ("a-.example.com", true),
            ("example.com:8080/path", true),
            ("example.com:", true),
            ("example.com:-1", true),
            ("example.com:+80", true),
            ("example.com: 80", true),
            ("example.com:080", true),
            ("0.0.0.0", true),
            ("255.255.255.255", true),
        ];
        for (input, expected) in valid_authority_cases {
            assert_eq!(valid_authority(input), *expected, "input {input:?}");
        }
        let has_scheme_cases: &[(&str, bool)] = &[
            ("example.com", false),
            ("example.com:8080", false),
            ("example.com:0", false),
            ("example.com:65535", false),
            ("example.com:65536", false),
            ("example.com:99999", false),
            ("münchen.de", false),
            ("faß.de", false),
            ("bücher.example", false),
            ("例子.测试", false),
            ("xn--mnchen-3ya.de", false),
            ("EXAMPLE.COM", false),
            ("example-.com", false),
            ("-example.com", false),
            ("exa_mple.com", false),
            ("a..com", false),
            ("a.b", false),
            ("a.bc", false),
            ("localhost", false),
            ("localhost:3000", false),
            ("localhost:abc", true),
            ("127.0.0.1", false),
            ("127.0.0.1:8080", false),
            ("256.1.1.1", false),
            ("01.2.3.4", false),
            ("1.2.3", false),
            ("1.2.3.4.5", false),
            ("co.uk", false),
            ("com.br", false),
            ("https://example.com/", true),
            ("https://example.com:99999/", true),
            ("https://256.1.1.1/", true),
            ("https://[::1]:8080/", true),
            ("https://[::1]:0/", true),
            ("https://[::1/", true),
            ("mailto:a@b.c", true),
            ("unknown:foo", true),
            ("unknown:123", false),
            ("file:///tmp/x", true),
            ("view-source:https://x.com/", true),
            ("hello world", false),
            ("", false),
            ("  example.com  ", false),
            ("example.com/path", false),
            ("example.com/path?q=1", false),
            ("sub.example.co.uk", false),
            ("a-b.example.com", false),
            ("a-.example.com", false),
            ("example.com:8080/path", false),
            ("example.com:", false),
            ("example.com:-1", false),
            ("example.com:+80", false),
            ("example.com: 80", false),
            ("example.com:080", false),
            ("0.0.0.0", false),
            ("255.255.255.255", false),
        ];
        for (input, expected) in has_scheme_cases {
            assert_eq!(has_scheme(input), *expected, "input {input:?}");
        }
    }

    #[test]
    fn scheme_detection_skips_host_port() {
        assert!(has_scheme("https://example.com/"));
        assert!(!has_scheme("localhost:3000"));
        assert!(!has_scheme("example.com:8080/x"));
        assert!(!has_scheme("example.com"));
    }

    #[test]
    fn authority_guards() {
        assert!(valid_authority("https://example.com/"));
        assert!(!valid_authority("https://example.com:99999/"));
        assert!(!valid_authority("https://example.com:abc/"));
        assert!(!valid_authority("https://256.1.1.1/"));
        assert!(valid_authority("https://[::1]:8080/"));
        assert!(!valid_authority("https://[::1/"));
        assert!(valid_authority("mailto:a@b.c")); // opaque: no authority
    }

    #[test]
    fn minus_one_zero_plus_one_301() {
        // Port: -1 (no colon / empty / 0), 0, +1 (1, 65535); overflow.
        assert!(valid_port("example.com")); // no port = ok
        assert!(!valid_port("example.com:0"));
        assert!(valid_port("example.com:1"));
        assert!(valid_port("example.com:65535"));
        assert!(!valid_port("example.com:65536"));
        assert!(!valid_port("example.com:"));
        assert!(!valid_port("example.com:+1"));
        assert!(!valid_port("example.com:-1"));
        // IPv4 octets: 255 (max), 256 (+1), 00/01 (leading zero), 3 groups (-1), 5 groups (+1).
        assert!(valid_ipv4("255.255.255.255"));
        assert!(!valid_ipv4("256.0.0.0"));
        assert!(!valid_ipv4("255.255.255"));
        assert!(!valid_ipv4("255.255.255.255.1"));
        assert!(valid_ipv4("0.0.0.0"));
        assert!(valid_ipv4("01.02.03.04"));
        assert!(!valid_ipv4("1.2.3.256"));
        // TLD length: 1 (-1), 2 (min), 3 (+1).
        assert!(!looks_like_url("a.b"));
        assert!(looks_like_url("a.bc"));
        assert!(looks_like_url("a.bcd"));
        // Empty / whitespace-only input.
        assert!(!looks_like_url(""));
        assert!(!looks_like_url("   "));
        // Scheme boundary: digit-first prefix is not a scheme.
        assert!(!has_scheme("1http://x"));
        assert!(has_scheme("http://x"));
    }

    #[test]
    fn port_and_ipv4_boundaries() {
        assert!(!valid_port("example.com:0")); // port 0 rejected
        assert!(valid_port("example.com:1"));
        assert!(valid_port("example.com:65535"));
        assert!(!valid_port("example.com:65536"));
        assert!(!valid_port("example.com:"));
        assert!(valid_ipv4("255.255.255.255"));
        assert!(!valid_ipv4("255.255.255.256"));
        assert!(valid_ipv4("01.2.3.4")); // leading zeros allowed by ^\d{1,3}$ (parity)
        assert!(valid_authority("https://[::1]:65535/"));
        assert!(!valid_authority("https://[::1]:65536/"));
        assert!(!valid_authority("https://[::1]:0/"));
        assert!(valid_authority("https://[::1]/"));
    }

    #[test]
    fn port_ipv4_smuggling_boundaries_284() {
        // Decimal-only: hex / sign / space smuggling rejected (Number('0x50') === 80 in TS).
        assert!(!valid_port("example.com:0x50"));
        assert!(!valid_port("example.com:+80"));
        assert!(!valid_port("example.com: 80"));
        assert!(!valid_port("example.com:80 "));
        assert!(!valid_port("example.com:99999999999999999999")); // u32 parse overflow
        assert!(valid_port("example.com:080")); // leading zeros OK, value 80
        // IPv4: octet len > 3 rejected even if numeric; 256+ rejected.
        assert!(!valid_ipv4("1000.1.1.1"));
        assert!(!valid_ipv4("256.1.1.1"));
        assert!(valid_ipv4("255.255.255.255"));
        assert!(!valid_ipv4("1.2.3.04x"));
        assert!(!valid_ipv4("1..3.4"));
        // valid_authority: hex port and overflow port rejected, userinfo stripped.
        assert!(!valid_authority("https://example.com:0x50/"));
        assert!(!valid_authority("https://user@example.com:99999999999999999999/"));
        assert!(valid_authority("https://user:pass@example.com:8443/"));
    }

    #[test]
    fn seeded_host_label_invariants() {
        let mut state: u64 = 2718;
        let mut next = move || {
            state = state.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            ((state >> 33) as u32 % 10) as usize
        };
        for _ in 0..40 {
            let n_labels = 2 + next() % 3; // 2..=4
            let mut parts = Vec::new();
            for _ in 0..n_labels - 1 {
                let len = 1 + next() % 5;
                parts.push((0..len).map(|_| (b'a' + next() as u8 % 26) as char).collect::<String>());
            }
            parts.push((0..(2 + next() % 3)).map(|_| (b'a' + next() as u8 % 26) as char).collect::<String>());
            let host = parts.join(".");
            assert!(looks_like_url(&host), "valid host {host}");
            assert!(looks_like_url(&format!("{host}:8080")), "valid host+port {host}");
            assert!(!looks_like_url(&format!("{host}:0")), "port 0 {host}");
            assert!(!looks_like_url(&format!("{host}:65536")), "port 65536 {host}");
            // Underscore in first label must break it.
            let bad = format!("_{}.{}", parts[0], parts[1..].join("."));
            assert!(!looks_like_url(&bad), "underscore host {bad}");
        }
    }

    #[test]
    fn url_like_inputs() {
        assert!(looks_like_url("example.com"));
        assert!(looks_like_url("https://example.com/path?q=1"));
        assert!(looks_like_url("localhost:3000"));
        assert!(looks_like_url("127.0.0.1:8080"));
        assert!(!looks_like_url("hello world"));
        assert!(!looks_like_url("co.uk"));
        assert!(!looks_like_url("256.1.1.1"));
        assert!(!looks_like_url("https://example.com:99999/"));
        assert!(!looks_like_url("localhost:abc"));
        assert!(!looks_like_url(""));
    }
}
