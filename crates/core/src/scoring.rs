//! Pure scoring / domain helpers ported from `apps/desktop/src/shared/url.ts`.
//! No I/O. Mirrors `fuzzyScore` and `domainOf` byte-for-byte.

/// Port of `fuzzyScore`. JS string indexing is UTF-16 code units; Rust
/// char indexing differs only for non-BMP characters, which the TS callers
/// (history titles, bookmark names) do not rely on for exact scores.
pub fn fuzzy_score(query: &str, text: &str) -> f64 {
    let q: Vec<char> = query.trim().to_ascii_lowercase().chars().collect();
    let t: Vec<char> = text.to_ascii_lowercase().chars().collect();
    if q.is_empty() { return 0.0; }
    if t == q { return 1000.0; }
    let idx = t.windows(q.len()).position(|w| w == q.as_slice());
    if let Some(i) = idx {
        return if i == 0 { 800.0 - t.len() as f64 * 0.1 } else { 600.0 - i as f64 - t.len() as f64 * 0.1 };
    }
    let mut qi = 0usize;
    let mut score = 0.0f64;
    let mut streak = 0.0f64;
    for &c in &t {
        if qi < q.len() && c == q[qi] {
            qi += 1;
            streak += 1.0;
            score += 10.0 + streak * 2.0;
        } else {
            streak = 0.0;
        }
    }
    if qi == q.len() { 200.0 + score - t.len() as f64 * 0.05 } else { 0.0 }
}

const TWO_LEVEL: &[&str] = &[
    "co.uk", "com.br", "com.au", "co.jp", "com.mx", "co.in",
    "org.uk", "net.au", "com.ar", "com.tr",
];

/// Port of `hostnameOf` (lowercased).
pub fn hostname_of(url: &str) -> String {
    url::Url::parse(url).ok().and_then(|u| u.host_str().map(|h| h.to_ascii_lowercase())).unwrap_or_default()
}

/// Port of `domainOf`: eTLD+1 heuristic with IP/localhost/single-label
/// pass-through, so vault autofill never collapses `127.0.0.1` to `0.1`.
pub fn domain_of(url: &str) -> String {
    let host = hostname_of(url).trim_end_matches('.').to_string();
    if host.is_empty() { return host; }
    let is_ip = {
        let parts: Vec<&str> = host.split('.').collect();
        parts.len() == 4 && parts.iter().all(|p| !p.is_empty() && p.len() <= 3 && p.chars().all(|c| c.is_ascii_digit()) && p.parse::<u32>().is_ok_and(|n| n <= 255))
    };
    if is_ip || host == "localhost" || !host.contains('.') { return host; }
    let parts: Vec<&str> = host.split('.').collect();
    if parts.len() <= 2 { return host; }
    let last2 = parts[parts.len() - 2..].join(".");
    if TWO_LEVEL.contains(&last2.as_str()) && parts.len() >= 3 {
        parts[parts.len() - 3..].join(".")
    } else {
        last2
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fuzzy_exact_and_prefix() {
        assert_eq!(fuzzy_score("github", "github"), 1000.0);
        let prefix = fuzzy_score("git", "github");
        assert!((prefix - (800.0 - 6.0 * 0.1)).abs() < 1e-9);
    }

    #[test]
    fn fuzzy_subsequence_and_miss() {
        assert!(fuzzy_score("gh", "github") > 0.0);
        assert_eq!(fuzzy_score("xyz", "github"), 0.0);
        assert_eq!(fuzzy_score("  ", "github"), 0.0);
    }

    #[test]
    fn domain_heuristic() {
        assert_eq!(domain_of("https://sub.example.com/path"), "example.com");
        assert_eq!(domain_of("https://example.com/"), "example.com");
        assert_eq!(domain_of("https://www.bbc.co.uk/news"), "bbc.co.uk");
        assert_eq!(domain_of("https://127.0.0.1:8080/"), "127.0.0.1");
        assert_eq!(domain_of("http://localhost:3000/"), "localhost");
        assert_eq!(domain_of("https://intranet/"), "intranet");
        assert_eq!(domain_of("garbage"), "");
        assert_eq!(domain_of("https://example.com./"), "example.com");
    }
}
