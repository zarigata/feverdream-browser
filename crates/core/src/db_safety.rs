//! Database corruption detection ported from `apps/desktop/src/main/db.ts`.
//! Pure: the caller performs the file move; this only decides *whether*
//! an error is corruption and *where* the quarantine copy goes.

/// Port of `isCorruptionError`: SQLite primary codes 11 (IOERR) and 26
/// (NOTADB), including extended codes whose low byte matches, or the
/// classic error messages.
pub fn is_corruption_error(errcode: Option<i64>, message: Option<&str>) -> bool {
    if let Some(code) = errcode {
        if code == 11 || code == 26 || (code & 0xff) == 11 || (code & 0xff) == 26 {
            return true;
        }
    }
    if let Some(msg) = message {
        let lower = msg.to_ascii_lowercase();
        if lower.contains("file is not a database") || lower.contains("database disk image is malformed") {
            return true;
        }
    }
    false
}

/// Port of the quarantine path format: `{dbPath}.corrupt-{stamp}-{pid}`.
pub fn quarantine_db_path(db_path: &str, stamp: i64, pid: u32) -> String {
    format!("{db_path}.corrupt-{stamp}-{pid}")
}

/// SQLite file magic (first 16 bytes of a valid header).
pub const SQLITE_MAGIC: &[u8] = b"SQLite format 3\0";

/// True when the header bytes are empty, too short, or not SQLite magic —
/// the cheap pre-check before attempting to open a suspicious database.
pub fn header_looks_corrupt(header: &[u8]) -> bool {
    header.len() < SQLITE_MAGIC.len() || &header[..SQLITE_MAGIC.len()] != SQLITE_MAGIC
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn corruption_codes_and_messages() {
        assert!(is_corruption_error(Some(26), None));
        assert!(is_corruption_error(Some(11), None));
        assert!(is_corruption_error(Some(0x8000_001a), None)); // extended 26
        assert!(is_corruption_error(Some(0x8000_000b), None)); // extended 11
        assert!(!is_corruption_error(Some(1), None));
        assert!(!is_corruption_error(None, None));
        assert!(is_corruption_error(None, Some("file is not a database")));
        assert!(is_corruption_error(None, Some("database disk image is malformed")));
        assert!(!is_corruption_error(None, Some("constraint failed")));
    }

    #[test]
    fn corruption_code_boundaries() {
        assert!(!is_corruption_error(Some(10), None)); // one below 11
        assert!(!is_corruption_error(Some(12), None));
        assert!(!is_corruption_error(Some(25), None)); // one below 26
        assert!(!is_corruption_error(Some(27), None));
        assert!(!is_corruption_error(Some(0x8000_001b), None)); // extended 27
        assert!(is_corruption_error(Some(0x1000_000b), None)); // low byte 11
        assert!(!is_corruption_error(Some(-1), None));
        assert!(!is_corruption_error(Some(-11), None));
        assert!(is_corruption_error(None, Some("FILE IS NOT A DATABASE"))); // case-insensitive
        assert!(is_corruption_error(None, Some("Error: database disk image is malformed.")));
        assert!(!is_corruption_error(None, Some("malformed")));
    }

    #[test]
    fn minus_one_zero_plus_one_305() {
        // errcode: 10 (-1 of 11), 11, 12 (+1); 25, 26, 27; negative codes.
        assert!(!is_corruption_error(Some(10), None));
        assert!(is_corruption_error(Some(11), None));
        assert!(!is_corruption_error(Some(12), None));
        assert!(!is_corruption_error(Some(25), None));
        assert!(is_corruption_error(Some(26), None));
        assert!(!is_corruption_error(Some(27), None));
        assert!(!is_corruption_error(Some(0), None));
        assert!(!is_corruption_error(Some(-1), None));
        assert!(!is_corruption_error(Some(-26), None));
        // Extended codes: low byte 0x0a/0x0b/0x0c and 0x19/0x1a/0x1b.
        assert!(!is_corruption_error(Some(0x0100_000a), None));
        assert!(is_corruption_error(Some(0x0100_000b), None));
        assert!(!is_corruption_error(Some(0x0100_000c), None));
        assert!(!is_corruption_error(Some(0x0100_0019), None));
        assert!(is_corruption_error(Some(0x0100_001a), None));
        assert!(!is_corruption_error(Some(0x0100_001b), None));
        // Header length: 0, 15 (-1), 16, 17 (+1).
        assert!(header_looks_corrupt(&[]));
        assert!(header_looks_corrupt(&SQLITE_MAGIC[..15]));
        assert!(!header_looks_corrupt(SQLITE_MAGIC));
        assert!(!header_looks_corrupt(b"SQLite format 3\0x"));
        // Message-only fallthrough at boundary substrings.
        assert!(!is_corruption_error(None, Some("")));
        assert!(!is_corruption_error(Some(1), Some("constraint failed")));
    }

    #[test]
    fn header_length_boundaries() {
        assert!(header_looks_corrupt(&SQLITE_MAGIC[..15])); // one byte short
        assert!(!header_looks_corrupt(SQLITE_MAGIC)); // exactly 16 bytes
        let mut wrong_last = SQLITE_MAGIC.to_vec();
        wrong_last[15] = b'X';
        assert!(header_looks_corrupt(&wrong_last));
        assert!(!header_looks_corrupt(b"SQLite format 3\0xxxx")); // 17+ bytes
        assert_eq!(quarantine_db_path("", 0, 0), ".corrupt-0-0");
    }

    #[test]
    fn quarantine_path_and_header() {
        assert_eq!(quarantine_db_path("profile.db", 1_700_000_000_000, 42), "profile.db.corrupt-1700000000000-42");
        assert!(!header_looks_corrupt(b"SQLite format 3\0rest"));
        assert!(header_looks_corrupt(b"garbage"));
        assert!(header_looks_corrupt(b""));
    }
}
