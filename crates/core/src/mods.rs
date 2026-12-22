//! Mod package safety helpers ported from `apps/desktop/src/main/mods.ts`:
//! relative-path traversal guards, theme-value injection guards, and
//! manifest id/version/key validation.

/// Port of `normalizeEntryName`: backslashes become slashes, leading `./`
/// segments are stripped. TS `/^\.\/+/` strips one run of `./` chars only
/// (`././x` → `./x`, `.//x` → `x`); `trim_start_matches("./")` would strip
/// repeated segments and diverge.
pub fn normalize_entry_name(raw: &str) -> String {
    let replaced: String = raw.chars().map(|c| if c == '\\' { '/' } else { c }).collect();
    // Single pass: consume one '.' then a run of '/'. Any other prefix stays.
    // TS `/^\.\/+/'`: '.' followed by ONE OR MORE '/' — a second '.'
    // (e.g. `..//x`) must not strip.
    let mut chars = replaced.chars();
    if chars.next() == Some('.') && chars.clone().next() == Some('/') {
        let rest: String = chars.collect();
        return rest.trim_start_matches('/').to_string();
    }
    replaced
}

/// Port of `isSafeRelPath`: no NUL, no absolute/Windows-drive prefixes,
/// no `..`, `.`, or empty segments.
pub fn is_safe_rel_path(rel: &str) -> bool {
    if rel.is_empty() || rel.contains('\0') { return false; }
    if rel.starts_with('/') || rel.starts_with('\\') { return false; }
    let bytes = rel.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' { return false; }
    let normalized: String = rel.chars().map(|c| if c == '\\' { '/' } else { c }).collect();
    !normalized.split('/').any(|p| p == ".." || p == "." || p.is_empty())
}

/// Port of `extOf` (`path.extname` lowercased): extension from the last dot,
/// but a leading dot of a dotfile (`.css`) is not an extension, and a
/// trailing dot yields `"."`. Empty for no dot.
pub fn ext_of(name: &str) -> String {
    // Only the last path segment matters (path.extname semantics).
    let base = name.rsplit('/').next().unwrap_or("");
    match base.rfind('.') {
        Some(i) if i > 0 => base[i..].to_ascii_lowercase(),
        _ => String::new(),
    }
}

/// Port of `isSafeThemeValue`: non-empty, <= 200 chars, and free of CSS
/// breakout / injection patterns.
pub fn is_safe_theme_value(value: &str) -> bool {
    if value.is_empty() || value.chars().count() > 200 { return false; }
    if value.chars().any(|c| matches!(c, ';' | '{' | '}' | '<' | '>' | '\\') || (c as u32) < 0x20 || c == '\u{7f}') {
        return false;
    }
    let lower = value.to_ascii_lowercase();
    // `url\s*(` / `expression\s*\(` (TS regex, whitespace between name and
    // paren) plus the other literal bad patterns.
    for name in ["url", "expression"] {
        // Split on '(': the segment before each '(' ends at the paren.
        // Trim trailing whitespace; the check is that the segment ENDS
        // with `name` (the char before it, if any, must be whitespace
        // or the segment start, mirroring `\bname\s*\(`).
        // Only segments *preceding* a '(' can match `name\s*\(`; the last
        // split segment (no paren after it) must be skipped.
        let mut segs = lower.split('(').collect::<Vec<_>>();
        segs.pop();
        for seg in segs {
            let tail = seg.trim_end();
            let start = tail.len().saturating_sub(name.len());
            if tail.ends_with(name) && (start == 0 || tail.as_bytes()[start - 1].is_ascii_whitespace()) {
                return false;
            }
        }
    }
    let bad = ["javascript:", "@import", "/*", "*/"];
    if bad.iter().any(|m| lower.contains(m)) { return false; }
    true
}

/// Port of the `ID_RE` manifest id check: 2-41 chars, `[a-z0-9][a-z0-9-]{1,40}`.
pub fn is_valid_mod_id(id: &str) -> bool {
    let len = id.chars().count();
    (2..=41).contains(&len)
        && id.chars().next().is_some_and(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
        && id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

/// Port of `VERSION_RE`: semver-ish `x.y.z` with optional prerelease/build.
pub fn is_valid_mod_version(version: &str) -> bool {
    let mut parts = version.splitn(2, ['-', '+']);
    let core = parts.next().unwrap_or("");
    let nums: Vec<&str> = core.split('.').collect();
    if nums.len() != 3 || !nums.iter().all(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit())) {
        return false;
    }
    let tail = &version[core.len()..];
    if tail.is_empty() { return true; }
    // One optional `-prerelease` then one optional `+build` suffix.
    let body = tail.strip_prefix('-').or_else(|| tail.strip_prefix('+')).unwrap_or("");
    if body.is_empty() { return false; }
    let mut segments = body.splitn(2, '+');
    let pre = segments.next().unwrap_or("");
    if pre.is_empty() || !pre.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-')) { return false; }
    match segments.next() {
        None => true,
        Some(build) => !build.is_empty() && build.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-')),
    }
}

/// Port of `THEME_KEY_RE`: `--fd-` followed by lowercase alphanumerics/dashes.
pub fn is_valid_theme_key(key: &str) -> bool {
    key.starts_with("--fd-") && key[5..].chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
        && !key[5..].is_empty()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn traversal_blocked() {
        assert!(is_safe_rel_path("assets/theme.css"));
        assert!(!is_safe_rel_path("../evil"));
        assert!(!is_safe_rel_path("a/../b"));
        assert!(!is_safe_rel_path("/abs/path"));
        assert!(!is_safe_rel_path("C:\\evil"));
        assert!(!is_safe_rel_path("a//b"));
        assert!(!is_safe_rel_path(""));
        assert!(!is_safe_rel_path("a/./b"));
    }

    #[test]
    fn entry_names_normalized() {
        assert_eq!(normalize_entry_name("./assets\\x.png"), "assets/x.png");
        assert_eq!(normalize_entry_name("manifest.json"), "manifest.json");
    }

    #[test]
    fn theme_values_guarded() {
        assert!(is_safe_theme_value("#ff5d8f"));
        assert!(is_safe_theme_value("rgba(0, 0, 0, 0.5)"));
        assert!(!is_safe_theme_value("red; } body {"));
        assert!(!is_safe_theme_value("url(http://evil/x)"));
        assert!(!is_safe_theme_value("javascript:alert(1)"));
        assert!(!is_safe_theme_value(&"x".repeat(201)));
        assert!(!is_safe_theme_value(""));
    }

    #[test]
    fn manifest_validators() {
        assert!(is_valid_mod_id("my-mod"));
        assert!(!is_valid_mod_id("a"));
        assert!(!is_valid_mod_id("My-Mod"));
        assert!(!is_valid_mod_id("-bad"));
        assert!(is_valid_mod_version("1.0.0"));
        assert!(is_valid_mod_version("1.0.0-beta.1+build.5"));
        assert!(!is_valid_mod_version("1.0"));
        assert!(!is_valid_mod_version("v1.0.0"));
        assert!(is_valid_theme_key("--fd-bg"));
        assert!(!is_valid_theme_key("--other"));
        assert!(!is_valid_theme_key("--fd-BG"));
    }

    #[test]
    fn version_suffix_boundaries() {
        assert!(!is_valid_mod_version("1.0.0-")); // empty prerelease
        assert!(!is_valid_mod_version("1.0.0+")); // empty build
        assert!(is_valid_mod_version("1.0.0+build")); // build without prerelease
        assert!(!is_valid_mod_version("1.0.0-alpha+build+extra")); // two '+' splits
        assert!(is_valid_mod_version("1.0.0-alpha..1")); // consecutive dots allowed by VERSION_RE [0-9A-Za-z.-]+
        assert!(!is_valid_mod_version("1.0.0-alpha_1")); // underscore not allowed
        assert!(!is_valid_mod_version("1.0.0-alpha+build_2"));
        assert!(!is_valid_mod_version("1..0")); // empty numeric part
        assert!(!is_valid_mod_version("1.0.0.0")); // four parts
        assert!(!is_valid_mod_version("1.0.x"));
        assert!(!is_valid_mod_version(""));
        assert!(is_valid_mod_version("0.0.0"));
    }

    #[test]
    fn id_and_theme_key_boundaries() {
        assert!(!is_valid_mod_id("")); // empty
        assert!(!is_valid_mod_id(&"a".repeat(42))); // one over 41
        assert!(is_valid_mod_id(&"a".repeat(41))); // exactly 41
        assert!(is_valid_mod_id("ab")); // exactly 2
        assert!(!is_valid_mod_id("a b")); // space
        assert!(is_valid_theme_key("--fd-a")); // single char suffix
        assert!(!is_valid_theme_key("--fd-")); // empty suffix
        assert!(!is_valid_theme_key("--fd"));
        assert!(!is_valid_theme_key("--fd-a_b")); // underscore
    }

    #[test]
    fn extensions_lowercased() {
        assert_eq!(ext_of("Theme.CSS"), ".css");
        assert_eq!(ext_of("noext"), "");
    }

    #[test]
    fn normalize_and_ext_ts_parity() {
        assert_eq!(normalize_entry_name(".//x"), "x");
        assert_eq!(normalize_entry_name("././x"), "./x"); // TS: one run only
        assert_eq!(normalize_entry_name("..//x"), "..//x");
        assert_eq!(normalize_entry_name(".../x"), ".../x");
        assert_eq!(normalize_entry_name(".x"), ".x");
        assert_eq!(normalize_entry_name("./x"), "x");
        assert_eq!(ext_of(".css"), ""); // dotfile: no extension
        assert_eq!(ext_of("..css"), ".css");
        assert_eq!(ext_of("a."), ".");
        assert_eq!(ext_of("a.tar.GZ"), ".gz");
        assert_eq!(ext_of("dir.with.dots/file"), "");
    }

    #[test]
    fn rel_path_and_entry_oracle_311() {
        // Independent oracle: rel-path safety.
        assert!(is_safe_rel_path("a/b/c.css"));
        assert!(is_safe_rel_path("a-b_c/d.txt"));
        assert!(!is_safe_rel_path(""));
        assert!(!is_safe_rel_path("/a"));
        assert!(!is_safe_rel_path("\\a"));
        assert!(!is_safe_rel_path("C:/a"));
        assert!(!is_safe_rel_path("c:\\a"));
        assert!(!is_safe_rel_path("../a"));
        assert!(!is_safe_rel_path("a/../b"));
        assert!(!is_safe_rel_path("a/./b"));
        assert!(!is_safe_rel_path("a//b"));
        assert!(!is_safe_rel_path("a/"));
        assert!(!is_safe_rel_path("a\0b"));
        assert!(is_safe_rel_path("a..b/c")); // ".." only as a full segment
        // normalize_entry_name: TS `/^\.\/+/` single-run semantics.
        assert_eq!(normalize_entry_name("./x.css"), "x.css");
        assert_eq!(normalize_entry_name(".//x.css"), "x.css");
        assert_eq!(normalize_entry_name("././x.css"), "./x.css");
        assert_eq!(normalize_entry_name("..//x.css"), "..//x.css");
        assert_eq!(normalize_entry_name("dir\\file.css"), "dir/file.css");
        assert_eq!(normalize_entry_name("x.css"), "x.css");
        // ext_of: Node path.extname semantics.
        assert_eq!(ext_of("a/b.CSS"), ".css");
        assert_eq!(ext_of(".css"), "");
        assert_eq!(ext_of("a."), ".");
        assert_eq!(ext_of("a"), "");
        assert_eq!(ext_of("dir.with.dots/file"), "");
        assert_eq!(ext_of("a.tar.GZ"), ".gz");
    }

    #[test]
    fn theme_value_length_and_control_boundaries_297() {
        assert!(is_safe_theme_value(&"x".repeat(199)));
        assert!(is_safe_theme_value(&"x".repeat(200))); // exactly at cap
        assert!(!is_safe_theme_value(&"x".repeat(201))); // one over
        assert!(is_safe_theme_value("a b")); // 0x20 space allowed
        assert!(!is_safe_theme_value("a\u{1f}b")); // 0x1f control rejected
        assert!(!is_safe_theme_value("a\u{7f}b")); // DEL rejected
        assert!(is_safe_theme_value("a\u{80}b")); // 0x80 not < 0x20, allowed
        assert!(is_safe_theme_value("url")); // no paren -> allowed (needs '(')
    }

    #[test]
    fn theme_value_whitespace_paren() {
        assert!(!is_safe_theme_value("url (x)")); // url\s*(
        assert!(!is_safe_theme_value("a expression (x)"));
        assert!(is_safe_theme_value("curly url")); // no paren
    }
}
