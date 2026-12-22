//! Pure settings primitives ported from `apps/desktop/src/main/settings.ts`.
//! The full `Settings` struct stays TypeScript for now; these are the
//! validation/clamping decisions every normalization depends on.

/// Port of `num`: finite numbers only, otherwise the fallback.
pub fn num(value: Option<f64>, fallback: f64) -> f64 {
    value.filter(|v| v.is_finite()).unwrap_or(fallback)
}

/// Port of `clamp`: fallback for non-finite, bounded to [min, max],
/// optionally floored to an integer.
pub fn clamp(value: Option<f64>, min: f64, max: f64, fallback: f64, integer: bool) -> f64 {
    let bounded = num(value, fallback).clamp(min, max);
    if integer { bounded.floor() } else { bounded }
}

/// Port of `bool`: only actual booleans are honored.
pub fn bool_value(value: Option<bool>, fallback: bool) -> bool {
    value.unwrap_or(fallback)
}

/// Port of `str`: only actual strings are honored.
pub fn str_value<'a>(value: Option<&'a str>, fallback: &'a str) -> &'a str {
    value.unwrap_or(fallback)
}

/// Port of `enumStr`: value must be in the allowed set.
pub fn enum_str<'a>(value: Option<&'a str>, allowed: &[&'a str], fallback: &'a str) -> &'a str {
    match value {
        Some(v) if allowed.contains(&v) => v,
        _ => fallback,
    }
}

/// Port of `safePageUrl`: only feverdream://, http(s):// and about:blank
/// survive; everything else (script/data/file schemes, blanks unless
/// allowed) falls back.
pub fn safe_page_url(value: Option<&str>, fallback: &str, allow_empty: bool) -> String {
    let Some(value) = value else { return fallback.to_string() };
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return if allow_empty { String::new() } else { fallback.to_string() };
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("feverdream://") || lower.starts_with("http://") || lower.starts_with("https://") || lower == "about:blank" {
        trimmed.to_string()
    } else {
        fallback.to_string()
    }
}

/// Port of the `customCss` bound: cap at 100,000 characters. TS uses
/// `.slice(0, 100_000)`, which counts UTF-16 code units (not chars), so
/// truncate on UTF-16 unit boundaries to match byte-for-byte.
pub fn bound_custom_css(css: &str) -> String {
    let mut units = 0usize;
    let mut out = String::with_capacity(css.len());
    for ch in css.chars() {
        let w = ch.len_utf16();
        if units + w > 100_000 { break; }
        units += w;
        out.push(ch);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clamp_bounds_and_fallbacks() {
        assert_eq!(clamp(Some(2.0), 0.0, 1.0, 0.5, false), 1.0);
        assert_eq!(clamp(Some(-1.0), 0.0, 1.0, 0.5, false), 0.0);
        assert_eq!(clamp(Some(0.25), 0.0, 1.0, 0.5, false), 0.25);
        assert_eq!(clamp(None, 0.0, 1.0, 0.5, false), 0.5);
        assert_eq!(clamp(Some(f64::NAN), 0.0, 1.0, 0.5, false), 0.5);
        assert_eq!(clamp(Some(f64::INFINITY), 0.0, 1.0, 0.5, false), 0.5);
        assert_eq!(clamp(Some(1.9), 0.0, 1440.0, 0.0, true), 1.0);
        assert_eq!(clamp(Some(2000.0), 0.0, 1440.0, 0.0, true), 1440.0);
    }

    #[test]
    fn enum_only_allowed_values() {
        assert_eq!(enum_str(Some("compact"), &["comfortable", "compact"], "comfortable"), "compact");
        assert_eq!(enum_str(Some("huge"), &["comfortable", "compact"], "comfortable"), "comfortable");
        assert_eq!(enum_str(None, &["comfortable"], "comfortable"), "comfortable");
    }

    #[test]
    fn page_urls_are_safe() {
        assert_eq!(safe_page_url(Some("https://example.com/"), "feverdream://newtab", false), "https://example.com/");
        assert_eq!(safe_page_url(Some("feverdream://settings"), "feverdream://newtab", false), "feverdream://settings");
        assert_eq!(safe_page_url(Some("about:blank"), "feverdream://newtab", false), "about:blank");
        assert_eq!(safe_page_url(Some("file:///etc/passwd"), "feverdream://newtab", false), "feverdream://newtab");
        assert_eq!(safe_page_url(Some("javascript:alert(1)"), "feverdream://newtab", false), "feverdream://newtab");
        assert_eq!(safe_page_url(Some(""), "feverdream://newtab", true), "");
        assert_eq!(safe_page_url(Some(""), "feverdream://newtab", false), "feverdream://newtab");
        assert_eq!(safe_page_url(None, "feverdream://newtab", false), "feverdream://newtab");
    }

    #[test]
    fn css_bounded() {
        assert_eq!(bound_custom_css("a{}").len(), 3);
        assert_eq!(bound_custom_css(&"x".repeat(150_000)).chars().count(), 100_000);
    }

    #[test]
    fn clamp_integer_floors_at_max_plus_fraction() {
        // max + 1 (2000) caps to max; max + 0.9 floors to max (1440), not max+1.
        assert_eq!(clamp(Some(1440.9), 0.0, 1440.0, 0.0, true), 1440.0);
        assert_eq!(clamp(Some(1441.0), 0.0, 1440.0, 0.0, true), 1440.0);
        assert_eq!(clamp(Some(-0.5), 0.0, 1440.0, 0.0, true), 0.0);
        assert_eq!(clamp(Some(0.9), 0.0, 1440.0, 0.0, true), 0.0);
        assert_eq!(clamp(Some(1.0), 0.0, 1440.0, 0.0, true), 1.0);
    }

    #[test]
    fn safe_page_url_case_insensitive_schemes() {
        assert_eq!(safe_page_url(Some("HTTPS://EXAMPLE.COM/"), "fallback", false), "HTTPS://EXAMPLE.COM/");
        assert_eq!(safe_page_url(Some("  about:BLANK "), "fallback", false), "about:BLANK");
        assert_eq!(safe_page_url(Some("FILE:///etc/passwd"), "fallback", false), "fallback");
        assert_eq!(safe_page_url(Some("data:text/html,hi"), "fallback", false), "fallback");
        assert_eq!(safe_page_url(Some("https:/missing-slash"), "fallback", false), "fallback");
    }

    #[test]
    fn clamp_inverted_and_non_finite_inputs() {
        assert_eq!(num(Some(f64::NEG_INFINITY), 42.0), 42.0);
        assert_eq!(num(Some(-1.5), 0.0), -1.5);
        assert_eq!(clamp(Some(f64::NEG_INFINITY), 0.0, 1.0, 0.5, false), 0.5);
        assert_eq!(clamp(Some(0.5), 0.0, 1.0, 0.5, true), 0.0); // floor to 0
        assert_eq!(clamp(Some(1.0), 0.0, 1.0, 0.5, true), 1.0); // at max, integer
        assert_eq!(clamp(Some(-1.0), 0.0, 1.0, 0.5, true), 0.0); // below min floors to 0
    }

    #[test]
    fn enum_and_page_edges() {
        assert_eq!(enum_str(Some("Compact"), &["compact"], "fallback"), "fallback"); // case-sensitive
        assert_eq!(safe_page_url(Some("about:blank/"), "fallback", false), "fallback"); // not exact match
        assert_eq!(safe_page_url(Some("feverdream:/one-slash"), "fallback", false), "fallback");
        assert_eq!(safe_page_url(Some("   "), "fallback", true), "");
        assert_eq!(safe_page_url(Some("   "), "fallback", false), "fallback");
    }

    #[test]
    fn clamp_integer_threshold_below_at_above_315() {
        // Independently derived: integer=true floors AFTER clamping to
        // [44, 80]; below min -> min, at min -> min, above -> floor.
        assert_eq!(clamp(Some(43.999), 44.0, 80.0, 60.0, true), 44.0);
        assert_eq!(clamp(Some(44.0), 44.0, 80.0, 60.0, true), 44.0);
        assert_eq!(clamp(Some(44.001), 44.0, 80.0, 60.0, true), 44.0);
        assert_eq!(clamp(Some(79.999), 44.0, 80.0, 60.0, true), 79.0);
        assert_eq!(clamp(Some(80.0), 44.0, 80.0, 60.0, true), 80.0);
        assert_eq!(clamp(Some(80.001), 44.0, 80.0, 60.0, true), 80.0);
        // Non-integer mode keeps fractions; non-finite falls back.
        assert_eq!(clamp(Some(79.999), 44.0, 80.0, 60.0, false), 79.999);
        assert_eq!(clamp(Some(f64::NAN), 44.0, 80.0, 60.0, true), 60.0);
        assert_eq!(clamp(Some(f64::INFINITY), 44.0, 80.0, 60.0, true), 60.0);
        assert_eq!(clamp(None, 44.0, 80.0, 60.0, true), 60.0);
        assert_eq!(num(Some(f64::NEG_INFINITY), 1.5), 1.5);
        assert_eq!(num(Some(2.5), 1.5), 2.5);
    }

    #[test]
    fn clamp_and_css_exact_boundaries_299() {
        assert_eq!(clamp(Some(0.0), 0.0, 1.0, 0.5, false), 0.0); // at min
        assert_eq!(clamp(Some(1.0), 0.0, 1.0, 0.5, false), 1.0); // at max
        assert_eq!(clamp(Some(-0.0), 0.0, 1.0, 0.5, false), 0.0); // negative zero
        assert_eq!(clamp(Some(44.0), 44.0, 80.0, 60.0, false), 44.0); // sidebar min
        assert_eq!(clamp(Some(80.0), 44.0, 80.0, 60.0, false), 80.0); // sidebar max
        assert_eq!(clamp(Some(43.999), 44.0, 80.0, 60.0, false), 44.0);
        // CSS: exactly 100,000 UTF-16 units of BMP chars kept fully.
        let input = "é".repeat(100_000);
        assert_eq!(bound_custom_css(&input).chars().count(), 100_000);
        let input = "é".repeat(100_001);
        assert_eq!(bound_custom_css(&input).chars().count(), 100_000);
    }

    #[test]
    fn css_bound_respects_surrogate_pair_boundary() {
        // 99,999 ASCII chars + one emoji (2 UTF-16 units) = 100,001 units:
        // the emoji must be dropped entirely, not split.
        let input = format!("{}{}", "x".repeat(99_999), "\u{1F600}");
        let out = bound_custom_css(&input);
        assert_eq!(out.chars().count(), 99_999);
        // 99,998 ASCII + emoji = exactly 100,000 units: emoji is kept.
        let input = format!("{}{}", "x".repeat(99_998), "\u{1F600}");
        let out = bound_custom_css(&input);
        assert_eq!(out.chars().count(), 99_999);
        assert!(out.ends_with('\u{1F600}'));
    }
}
