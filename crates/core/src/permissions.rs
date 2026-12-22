//! Pure permission-classification helpers ported from
//! `apps/desktop/src/main/security.ts`. Electron session wiring stays in
//! TypeScript; the name/askable decisions are pure.

/// Port of `PERMISSION_NAMES` (display labels for prompts).
pub fn permission_label(name: &str) -> Option<&'static str> {
    Some(match name {
        "media" => "Camera & microphone",
        "camera" => "Camera",
        "microphone" => "Microphone",
        "geolocation" => "Location",
        "notifications" => "Notifications",
        "midi" | "midiSysex" => "MIDI devices",
        "pointerLock" => "Mouse lock",
        "fullscreen" => "Fullscreen",
        "openExternal" => "Open external applications",
        "clipboardSanitizedWrite" => "Clipboard write",
        "idleDetection" => "Idle detection",
        "windowManagement" => "Window management",
        _ => return None,
    })
}

const ASKABLE: &[&str] = &[
    "media", "camera", "microphone", "geolocation", "notifications",
    "midi", "midiSysex", "pointerLock", "clipboardSanitizedWrite",
    "idleDetection", "windowManagement",
];

/// Port of `ASKABLE`: permissions that can be prompted for. `fullscreen`
/// and `openExternal` are known but never askable.
pub fn is_askable(name: &str) -> bool {
    ASKABLE.contains(&name)
}

/// Validate a session partition id before handing it to Electron. Rejects
/// empty values, path separators, NULs and absolute paths — partitions are
/// identifiers, not filesystem paths.
pub fn safe_partition(partition: &str) -> Option<&str> {
    if partition.is_empty()
        || partition.contains('/')
        || partition.contains('\\')
        || partition.contains('\0')
        || partition.starts_with('.')
    {
        return None;
    }
    Some(partition)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn labels_cover_known_permissions() {
        assert_eq!(permission_label("camera"), Some("Camera"));
        assert_eq!(permission_label("midiSysex"), Some("MIDI devices"));
        assert_eq!(permission_label("bogus"), None);
    }

    #[test]
    fn askable_excludes_known_but_non_promptable() {
        assert!(is_askable("camera"));
        assert!(is_askable("windowManagement"));
        assert!(!is_askable("fullscreen"));
        assert!(!is_askable("openExternal"));
        assert!(!is_askable("bogus"));
    }

    #[test]
    fn label_askable_oracle_cross_check_303() {
        // Independent oracle: label map exhaustively, askable subset.
        let known: &[&str] = &[
            "media", "camera", "microphone", "geolocation", "notifications",
            "midi", "midiSysex", "pointerLock", "fullscreen", "openExternal",
            "clipboardSanitizedWrite", "idleDetection", "windowManagement",
        ];
        for name in known { assert!(permission_label(name).is_some(), "{name} unlabelled"); }
        // Exactly the two known-but-never-askable entries.
        let non_askable: Vec<&str> = known.iter().copied().filter(|n| !is_askable(n)).collect();
        assert_eq!(non_askable, ["fullscreen", "openExternal"]);
        // Every askable name has a label; unknown names have neither.
        for name in ["Media", "CAMERA", " camera", "camera ", "medi", "midiSysex2", "", "geolocations"] {
            assert_eq!(permission_label(name), None, "case/typo {name:?}");
            assert!(!is_askable(name), "case/typo {name:?}");
        }
    }

    #[test]
    fn partitions_are_identifiers_not_paths() {
        assert_eq!(safe_partition("persist:main"), Some("persist:main"));
        assert_eq!(safe_partition(""), None);
        assert_eq!(safe_partition("../escape"), None);
        assert_eq!(safe_partition("/abs"), None);
        assert_eq!(safe_partition("a\\b"), None);
        assert_eq!(safe_partition(".hidden"), None);
    }

    #[test]
    fn partition_boundaries() {
        assert_eq!(safe_partition("a/b"), None); // separator anywhere
        assert_eq!(safe_partition("trail/"), None);
        assert_eq!(safe_partition(".."), None); // starts with '.'
        assert_eq!(safe_partition("a\0b"), None); // NUL anywhere
        assert_eq!(safe_partition("persist:"), Some("persist:")); // colon is fine
        assert_eq!(safe_partition("x"), Some("x")); // single char
        assert_eq!(safe_partition("persist:main:extra"), Some("persist:main:extra"));
        assert_eq!(safe_partition("has space"), Some("has space")); // whitespace not rejected
    }

    #[test]
    fn askable_and_labels_agree_on_known_set() {
        // Every askable name has a label; every label that is askable is in ASKABLE.
        for name in ASKABLE {
            assert!(permission_label(name).is_some(), "{name} must have a label");
        }
        assert_eq!(permission_label("fullscreen"), Some("Fullscreen"));
        assert!(!is_askable("fullscreen"));
        assert!(!is_askable(""));
        assert!(!is_askable("Camera")); // case-sensitive
    }
}
