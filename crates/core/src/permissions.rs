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
    fn partitions_are_identifiers_not_paths() {
        assert_eq!(safe_partition("persist:main"), Some("persist:main"));
        assert_eq!(safe_partition(""), None);
        assert_eq!(safe_partition("../escape"), None);
        assert_eq!(safe_partition("/abs"), None);
        assert_eq!(safe_partition("a\\b"), None);
        assert_eq!(safe_partition(".hidden"), None);
    }
}
