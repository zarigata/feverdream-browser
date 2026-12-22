//! DNS-over-HTTPS provider resolution, ported from
//! `apps/desktop/src/shared/doh.ts`. Pure, no I/O. The private-host guard
//! is the security boundary: a synced payload must not reroute DNS through
//! loopback/private/metadata resolvers.

#[derive(Debug, PartialEq, Eq)]
pub struct DohProvider {
    pub id: &'static str,
    pub label: &'static str,
    pub url: &'static str,
}

pub const DOH_PROVIDERS: &[DohProvider] = &[
    DohProvider { id: "cloudflare", label: "Cloudflare (1.1.1.1)", url: "https://cloudflare-dns.com/dns-query" },
    DohProvider { id: "quad9", label: "Quad9", url: "https://dns.quad9.net/dns-query" },
    DohProvider { id: "google", label: "Google Public DNS", url: "https://dns.google/dns-query" },
    DohProvider { id: "quad9-unfiltered", label: "Quad9 (no filtering)", url: "https://dns10.quad9.net/dns-query" },
    DohProvider { id: "adguard", label: "AdGuard (blocks ads & trackers)", url: "https://dns.adguard-dns.com/dns-query" },
    DohProvider { id: "adguard-unfiltered", label: "AdGuard (no filtering)", url: "https://unfiltered.adguard-dns.com/dns-query" },
    DohProvider { id: "controld", label: "Control D (no logs)", url: "https://freedns.controld.com/p0" },
    DohProvider { id: "controld-ads", label: "Control D (blocks ads & trackers)", url: "https://freedns.controld.com/p2" },
];

pub fn is_private_host(host: &str) -> bool {
    let host = host.trim_start_matches('[').trim_end_matches(']').trim_end_matches('.');
    if host == "localhost" || host.ends_with(".localhost") || host.ends_with(".local") {
        return true;
    }
    if host == "::1" || host.starts_with("::ffff:") || host.starts_with("fe80") || host.starts_with("fc00") || host.starts_with("fd00") || host.starts_with("ff") {
        return true;
    }
    // IPv6 literals contain ':'; any remaining ':' means an IP literal.
    if host.contains(':') { return true; }
    let private_prefixes = [
        "127.", "10.", "172.16.", "172.17.", "172.18.", "172.19.", "172.20.",
        "172.21.", "172.22.", "172.23.", "172.24.", "172.25.", "172.26.",
        "172.27.", "172.28.", "172.29.", "172.30.", "172.31.", "192.168.",
        "169.254.", "0.", "100.64.", "100.65.", "100.66.", "100.67.", "100.68.",
        "100.69.", "100.70.", "100.71.", "100.72.", "100.73.", "100.74.",
        "100.75.", "100.76.", "100.77.", "100.78.", "100.79.", "100.80.",
        "100.81.", "100.82.", "100.83.", "100.84.", "100.85.", "100.86.",
        "100.87.", "100.88.", "100.89.", "100.90.", "100.91.", "100.92.",
        "100.93.", "100.94.", "100.95.", "100.96.", "100.97.", "100.98.",
        "100.99.", "100.100.", "100.101.", "100.102.", "100.103.",
        "100.104.", "100.105.", "100.106.", "100.107.", "100.108.",
        "100.109.", "100.110.", "100.111.", "100.112.", "100.113.",
        "100.114.", "100.115.", "100.116.", "100.117.", "100.118.",
        "100.119.", "100.120.", "100.121.", "100.122.", "100.123.",
        "100.124.", "100.125.", "100.126.", "100.127.",
    ];
    private_prefixes.iter().any(|p| host.starts_with(p))
}

/// Port of `resolveDohUrl`. Non-strings, blanks, unknown ids and non-public
/// https endpoints return `None`.
pub fn resolve_doh_url(provider: &str) -> Option<String> {
    let value = provider.trim();
    if value.is_empty() { return None; }
    if let Some(p) = DOH_PROVIDERS.iter().find(|p| p.id.eq_ignore_ascii_case(value)) {
        return Some(p.url.to_string());
    }
    if value.to_ascii_lowercase().starts_with("https://") {
        if let Ok(u) = url::Url::parse(value) {
            let host = u.host_str().unwrap_or_default().to_ascii_lowercase();
            if !is_private_host(&host) { return Some(value.to_string()); }
        }
    }
    None
}

/// Port of `dohProviderId`: canonical id for a stored DoH URL.
pub fn doh_provider_id(provider: &str) -> Option<&'static str> {
    let url = resolve_doh_url(provider)?;
    DOH_PROVIDERS.iter().find(|p| p.url == url).map(|p| p.id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_ids_case_insensitive() {
        assert_eq!(resolve_doh_url("Cloudflare"), Some("https://cloudflare-dns.com/dns-query".into()));
        assert_eq!(resolve_doh_url(" quad9 "), Some("https://dns.quad9.net/dns-query".into()));
        assert_eq!(doh_provider_id("https://dns.google/dns-query"), Some("google"));
        assert_eq!(doh_provider_id("custom"), None);
    }

    #[test]
    fn custom_public_https_allowed() {
        assert_eq!(resolve_doh_url("https://doh.example.org/dns-query"), Some("https://doh.example.org/dns-query".into()));
    }

    #[test]
    fn private_and_metadata_hosts_blocked() {
        for bad in [
            "https://localhost/dns-query", "https://foo.localhost/", "https://printer.local/",
            "https://127.0.0.1/", "https://127.5.6.7/", "https://10.0.0.1/", "https://172.16.0.1/",
            "https://172.31.255.255/", "https://192.168.1.1/", "https://169.254.169.254/",
            "https://0.0.0.0/", "https://100.64.0.1/", "https://100.127.255.255/",
            "https://[::1]/", "https://[fe80::1]/", "https://[fd00::1]/",
        ] {
            assert_eq!(resolve_doh_url(bad), None, "{bad}");
        }
    }

    #[test]
    fn boundary_public_ranges_allowed() {
        assert!(resolve_doh_url("https://172.15.0.1/").is_some());
        assert!(resolve_doh_url("https://172.32.0.1/").is_some());
        assert!(resolve_doh_url("https://100.63.0.1/").is_some());
        assert!(resolve_doh_url("https://100.128.0.1/").is_some());
    }

    #[test]
    fn non_https_and_blank_rejected() {
        assert_eq!(resolve_doh_url("http://cloudflare-dns.com/dns-query"), None);
        assert_eq!(resolve_doh_url(""), None);
        assert_eq!(resolve_doh_url("   "), None);
        assert_eq!(resolve_doh_url("unknown-id"), None);
    }

    #[test]
    fn ipv4_mapped_and_link_local_variants_blocked() {
        assert_eq!(resolve_doh_url("https://[::ffff:127.0.0.1]/"), None);
        assert_eq!(resolve_doh_url("https://[::ffff:10.0.0.1]/"), None);
        assert_eq!(resolve_doh_url("https://[fe80::1]/"), None);
        assert_eq!(resolve_doh_url("https://[fe81::1]/"), None); // any ':' literal is private
        assert_eq!(resolve_doh_url("https://[ff02::1]/"), None); // multicast
        assert_eq!(resolve_doh_url("https://[2606:4700:4700::1111]/"), None); // any IPv6 literal blocked
    }

    #[test]
    fn trailing_dot_hosts_blocked() {
        for u in ["https://localhost./", "https://localhost../", "https://foo.localhost./", "https://nas.local./"] {
            assert_eq!(resolve_doh_url(u), None, "{u}");
        }
        assert!(resolve_doh_url("https://dns.example.com./q").is_some());
    }

    #[test]
    fn cgnat_edges_exact() {
        assert_eq!(resolve_doh_url("https://100.63.255.255/"), Some("https://100.63.255.255/".into()));
        assert_eq!(resolve_doh_url("https://100.64.0.0/"), None);
        assert_eq!(resolve_doh_url("https://100.127.0.1/"), None);
        assert_eq!(resolve_doh_url("https://100.128.0.0/"), Some("https://100.128.0.0/".into()));
    }

    #[test]
    fn private_prefix_neighbors_allowed() {
        assert!(resolve_doh_url("https://192.169.0.1/").is_some()); // one above 192.168
        assert!(resolve_doh_url("https://192.167.0.1/").is_some());
        assert!(resolve_doh_url("https://128.0.0.1/").is_some()); // one above 127
        assert!(resolve_doh_url("https://11.0.0.1/").is_some()); // one above 10
        assert!(resolve_doh_url("https://1.0.0.1/").is_some()); // below 10, above 0
        assert!(resolve_doh_url("https://169.253.0.1/").is_some()); // below link-local
        assert!(resolve_doh_url("https://169.255.0.1/").is_some()); // above link-local
        assert!(!is_private_host("localhost.evil.com")); // suffix only, not prefix
        assert!(!is_private_host("notlocal")); // contains 'local' but no .local suffix
        assert!(!is_private_host("LOCALHOST")); // case-sensitive: callers lowercase host first
        assert!(is_private_host("localhost"));
        // IPv6 prefix boundaries: the TS originals (shared/doh.ts,
        // mods.ts) use the same ^(fe80|fc00|fd00|ff) + includes(':')
        // rules, so prefix look-alikes are classified private by design.
        for host in ["::1", "::ffff:8.8.8.8", "fe80::1", "fe80", "fc00::1", "fd00::1", "ff02::1", "2001:db8::1"] {
            assert!(is_private_host(host), "{host} should be private");
        }
        // One step below each prefix is still an IP literal (contains ':'),
        // so private via the ':' arm.
        for host in ["fe7f::1", "fbff::1", "feff::1"] {
            assert!(is_private_host(host), "{host} should be private");
        }
        // Names starting with the exact two-hex-digit prefixes (fe80, ff)
        // are private even without a ':'; fc00/fd00 need both digits.
        for host in ["fe80x", "ff0x"] {
            assert!(is_private_host(host), "{host} should be private");
        }
        for host in ["fc0x", "fd0x"] {
            assert!(!is_private_host(host), "{host} should be public");
        }
        // Look-alike DNS names: private in the port AND in the TS regex
        // (prefix-only match), pinned here so a future "fix" to CIDR
        // ranges must update both sides together.
        for host in ["fe800.example", "fc00.example", "fd00.example", "ff00.example"] {
            assert!(is_private_host(host), "{host} prefix look-alike");
        }
        // Genuinely public names just past the prefixes.
        for host in ["fe79.example", "fbff.example", "fdff.example", "fe.example", "8.8.8.8", "1.1.1.1"] {
            assert!(!is_private_host(host), "{host} should be public");
        }
    }

    #[test]
    fn private_host_minus_one_zero_plus_one_309() {
        // 172.16/12: 15 (-1), 16, 31 (max), 32 (+1).
        assert!(!is_private_host("172.15.0.1"));
        assert!(is_private_host("172.16.0.1"));
        assert!(is_private_host("172.31.255.255"));
        assert!(!is_private_host("172.32.0.1"));
        // CGNAT 100.64/10: 63 (-1), 64, 127 (max), 128 (+1).
        assert!(!is_private_host("100.63.0.1"));
        assert!(is_private_host("100.64.0.1"));
        assert!(is_private_host("100.127.255.255"));
        assert!(!is_private_host("100.128.0.1"));
        // Prefix traps: "127x"/"10x" must not match "127."/"10.".
        assert!(!is_private_host("127x.example.com"));
        assert!(!is_private_host("10x.example.com"));
        assert!(is_private_host("127.0.0.1"));
        assert!(is_private_host("10.255.255.255"));
        // Link-local / loopback / multicast boundaries.
        assert!(is_private_host("169.254.0.1"));
        assert!(!is_private_host("169.253.0.1"));
        assert!(!is_private_host("169.255.0.1"));
        assert!(is_private_host("0.0.0.0"));
        assert!(!is_private_host("1.0.0.0"));
        // resolve: private custom https rejected at each edge.
        assert_eq!(resolve_doh_url("https://172.15.0.1/dns-query"), Some("https://172.15.0.1/dns-query".into()));
        assert_eq!(resolve_doh_url("https://172.16.0.1/dns-query"), None);
        assert_eq!(resolve_doh_url("https://100.128.0.1/dns-query"), Some("https://100.128.0.1/dns-query".into()));
        assert_eq!(resolve_doh_url("https://100.127.0.1/dns-query"), None);
    }

    #[test]
    fn resolve_doh_url_10k_workload_under_baseline_288() {
        // Representative workload: 10k mixed resolves (private, public,
        // known ids) should stay well under 2000ms (no per-call allocation
        // blowup, no quadratic scan).
        let start = std::time::Instant::now();
        let cases = [
            "https://127.0.0.1/", "https://172.31.0.1/", "https://100.127.0.1/",
            "https://doh.example.org/dns-query", "https://8.8.8.8/", "cloudflare", "unknown",
        ];
        let mut hits = 0usize;
        for i in 0..10_000 {
            if resolve_doh_url(cases[i % cases.len()]).is_some() { hits += 1; }
        }
        let elapsed = start.elapsed();
        // Public cases: doh.example, 8.8.8.8, cloudflare = 3 of 7.
        assert_eq!(hits, 1428 * 3 + 1); // 7*1428=9996, +4 remainder: only doh.example public
        assert!(elapsed.as_millis() < 2000, "10k resolves took {elapsed:?}");
    }

    #[test]
    fn doh_provider_id_round_trips_known_urls_only() {
        assert_eq!(doh_provider_id("cloudflare"), Some("cloudflare"));
        assert_eq!(doh_provider_id("https://cloudflare-dns.com/dns-query"), Some("cloudflare"));
        assert_eq!(doh_provider_id("https://doh.example.org/dns-query"), None);
        assert_eq!(doh_provider_id("https://localhost/"), None);
    }
}
