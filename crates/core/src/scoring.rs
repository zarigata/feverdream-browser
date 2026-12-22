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
    fn fuzzy_tier_invariants_seeded() {
        // Fixed-seed LCG generates query/text pairs from a small alphabet;
        // invariants must hold for every pair: exact > prefix > middle >
        // subsequence > miss, and scoring is case-insensitive.
        let mut state: u64 = 31337;
        let mut next = move || {
            state = state.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            ((state >> 33) as u32 % 10) as usize
        };
        let alpha = ['a', 'b', 'c', 'd', 'e'];
        for _ in 0..50 {
            let t_len = 1 + next() % 8;
            let text: String = (0..t_len).map(|_| alpha[next() % 5]).collect();
            // Exact match (case-insensitive).
            assert_eq!(fuzzy_score(&text.to_uppercase(), &text), 1000.0, "exact {text}");
            // Prefix (first char) scores in the 800 tier, unless it is the whole text.
            if t_len > 1 {
                let prefix = fuzzy_score(&text[..1], &text);
                assert!((prefix - (800.0 - t_len as f64 * 0.1)).abs() < 1e-9, "prefix {text}");
            }
            // Subsequence (chars at even positions) scores in the 200 tier or 0 if empty.
            let sub: String = text.chars().step_by(2).collect();
            if t_len > 1 && !sub.is_empty() {
                assert!(fuzzy_score(&sub, &text) > 0.0 && fuzzy_score(&sub, &text) < 1000.0, "sub {sub} in {text}");
            }
            // Miss: 'z' never appears in alphabet.
            assert_eq!(fuzzy_score("z", &text), 0.0);
            // Trimming + case-insensitivity agree.
            assert_eq!(fuzzy_score(&format!("  {} ", text.to_uppercase()), &text), 1000.0);
        }
        // Middle substring tier: 600 - idx - len*0.1
        assert!((fuzzy_score("it", "github") - (600.0 - 1.0 - 6.0 * 0.1)).abs() < 1e-9);
    }

    #[test]
    fn fuzzy_10k_workload_seed312() {
        // Representative omnibox workload: 10k fuzzy_score calls over
        // seed-312 generated query/text pairs; must stay well under 2s
        // (linear scan, no quadratic blowup on misses).
        let mut state: u64 = 312;
        let mut next = move || {
            state = state.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            ((state >> 33) as u32 % 26) as u8
        };
        let words = ["github", "fever", "browser", "history", "bookmark", "settings", "download", "sync", "vault", "shield", "filter", "password"];
        let start = std::time::Instant::now();
        let mut hits = 0usize;
        for i in 0..10_000 {
            let w = words[i % words.len()];
            let mut q = String::new();
            for _ in 0..(next() % 4) as usize { q.push((b'a' + next()) as char); }
            if q.is_empty() { q.push_str(&w[..1]); }
            if fuzzy_score(&q, w) > 0.0 { hits += 1; }
        }
        let elapsed = start.elapsed();
        assert!(hits > 0);
        assert!(elapsed.as_millis() < 2000, "10k fuzzy_score took {elapsed:?}");
    }

    #[test]
    fn fuzzy_tier_ordering_seed287() {
        // Tier order must be total: exact (1000) > prefix (800) > middle
        // substring (600) > subsequence (200) > miss (0), for any case form.
        let text = "github";
        assert!(fuzzy_score("GITHUB", text) > fuzzy_score("git", text));
        assert!(fuzzy_score("git", text) > fuzzy_score("it", text)); // prefix 800 > middle 600
        assert!(fuzzy_score("it", text) > fuzzy_score("ghb", text)); // substring > subsequence
        assert!(fuzzy_score("ghb", text) > 0.0);
        assert_eq!(fuzzy_score("xyz", text), 0.0);
        // Permuted subsequence still matches (order within query preserved),
        // but a reversed query is a different subsequence -> 0 here.
        assert!(fuzzy_score("GHB", text) > 0.0);
        assert_eq!(fuzzy_score("bhg", text), 0.0);
        // Empty / whitespace query always 0, empty text with non-empty query 0.
        assert_eq!(fuzzy_score("", text), 0.0);
        assert_eq!(fuzzy_score("a", ""), 0.0);
    }

    #[test]
    fn domain_ip_and_two_level_boundaries() {
        assert_eq!(domain_of("https://255.255.255.255/"), "255.255.255.255"); // max octets
        assert_eq!(domain_of("https://256.1.1.1/"), ""); // invalid IPv4 -> Url::parse rejects host
        assert_eq!(domain_of("https://1.2.3.999/"), ""); // 999 octet -> invalid IPv4 -> parse rejects
        assert_eq!(domain_of("https://a.b.com.br/"), "b.com.br"); // two-level, 3 parts
        assert_eq!(domain_of("https://com.br/"), "com.br"); // two-level but 2 parts
        assert_eq!(domain_of("https://x.y.co.uk/"), "y.co.uk");
        assert_eq!(domain_of("https://a.b.c.example.com/"), "example.com");
        assert_eq!(domain_of("https://LOCALHOST/"), "localhost");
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
