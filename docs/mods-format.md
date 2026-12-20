# FeverDream Mod Format (`.fmod`)

A FeverDream mod is a **declarative** ZIP archive with a `.fmod` extension. Mods can change theme tokens, wallpapers, fonts, icons, cursor, splash screen, UI sounds, background music and the new-tab speed-dial layout. Mods **cannot execute JavaScript**, cannot load remote resources, and are fully validated before installation.

The validator lives in `apps/desktop/src/main/mods.ts`; this document matches its rules.

## 1. Archive structure

```
my-mod.fmod                 # ZIP archive (stored or deflated)
├── manifest.json           # required, at archive root (case-insensitive lookup)
├── wallpaper.webp          # optional assets referenced from manifest
├── icons/
│   ├── tab.png
│   └── settings.png
├── sounds/
│   ├── click.wav
│   ├── tab-open.ogg
│   └── music.mp3
├── cursor.cur
├── splash.png
└── fonts/
    └── custom.woff2
```

- `manifest.json` **must** be at the archive root.
- All referenced files must exist at the exact relative path given in the manifest.
- Directories are ignored; only files matter. Duplicate entry names are rejected.
- Exporting a mod in-app produces a `.fmod` containing `manifest.json` plus (for non-builtin mods) every installed file.

## 2. manifest.json

### Required fields

| Field | Type | Rules |
| --- | --- | --- |
| `id` | string | Slug matching `^[a-z0-9][a-z0-9-]{1,40}$` (a–z, 0–9, `-`; 2–41 chars). Must **not** collide with a built-in id: `feverdream-default`, `gx-neon`, `paper-light`. |
| `name` | string | Non-empty, trimmed, ≤ 80 chars. |
| `version` | string | Semver-ish, e.g. `1.0.0` or `1.2.0-beta.1+build7` (regex `^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$`). |
| `author` | string | Non-empty, trimmed, ≤ 80 chars. |
| `schemaVersion` | number | Must be `1`. |

### Optional fields

| Field | Type | Rules |
| --- | --- | --- |
| `description` | string | ≤ 2000 chars. |
| `theme` | object | Map of CSS custom property → string value. **Keys must match `^--fd-[a-z0-9-]+$`**. Values ≤ 200 chars and must not contain `;`, `{`, `}`, `<`, `>`, `\`, control chars, `url(`, `expression(`, `javascript:`, `@import`, `/*` or `*/`. |
| `wallpaper` | string | Safe relative path to an allowed image/video file. |
| `font` | string | Safe relative path to `.woff2`, `.ttf` or `.otf`. |
| `cursor` | string | Safe relative path to `.cur` or `.ani`. |
| `splash` | string | Safe relative path to an image. |
| `music` | string | Safe relative path to `.wav`, `.ogg` or `.mp3`. Background music. |
| `icons` | object | Map of icon name → safe relative path (allowed image extensions checked at validation; file must exist). |
| `sounds` | object | Map of sound slot → safe relative path, extension **must** be `.wav`, `.ogg` or `.mp3`, file must exist. |
| `speedDialLayout` | string | One of `grid`, `list`, `large`. |

### Sound slots (`sounds`)

`click`, `tabOpen`, `tabClose`, `navigate`, `download`, `error`, `toggle`, `keyPress`, `startup`.

If a slot is not mapped in the manifest, FeverDream also looks for `sounds/<slot>.wav|.ogg|.mp3` in the mod directory before falling back to built-in sounds. Built-in mods may only serve bundled files from `assets/audio/`.

### Example

```json
{
  "id": "midnight-rose",
  "name": "Midnight Rose",
  "version": "1.0.0",
  "author": "Your Name",
  "description": "Deep navy glass with neon rose accents and soft clicks.",
  "schemaVersion": 1,
  "theme": {
    "--fd-bg": "#0b0d14",
    "--fd-bg-elevated": "#141826",
    "--fd-accent": "#ff5d8f",
    "--fd-text": "#eef0f6",
    "--fd-radius": "12px"
  },
  "wallpaper": "wallpaper.webp",
  "font": "fonts/inter.woff2",
  "icons": {
    "tab": "icons/tab.png"
  },
  "sounds": {
    "click": "sounds/click.wav",
    "tabOpen": "sounds/tab-open.ogg",
    "startup": "sounds/startup.mp3"
  },
  "music": "sounds/ambient.mp3",
  "speedDialLayout": "grid"
}
```

## 3. Theme tokens (`--fd-*`)

Mods may override any `--fd-*` custom property. Values are plain CSS values (colors, lengths, font stacks, radii) validated against the unsafe-character rules above. Common tokens used by the chrome UI:

| Token | Purpose |
| --- | --- |
| `--fd-bg`, `--fd-bg-elevated`, `--fd-bg-overlay` | Base surfaces |
| `--fd-panel`, `--fd-panel-2` | Panels and cards |
| `--fd-line`, `--fd-line-strong` | Borders / dividers |
| `--fd-text`, `--fd-muted`, `--fd-dim` | Text hierarchy |
| `--fd-accent`, `--fd-accent-2`, `--fd-accent-deep` | Accent (rose by default) |
| `--fd-cyan`, `--fd-green`, `--fd-amber`, `--fd-danger` | Semantic colors |
| `--fd-radius`, `--fd-radius-sm`, `--fd-radius-lg` | Corner radii |
| `--fd-font`, `--fd-font-mono` | Font stacks |
| `--fd-tab-radius`, `--fd-tab-height`, `--fd-toolbar-height` | Chrome geometry |
| `--fd-shadow`, `--fd-glow` | Elevation and accent glow |

Unknown `--fd-*` keys are accepted (for forward compatibility) as long as they match the key regex and safe-value rules. Non-`--fd-` keys are rejected.

## 4. Allowed file extensions

`.json`, `.css`, `.txt`, `.wav`, `.ogg`, `.mp3`, `.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, `.webm`, `.woff2`, `.ttf`, `.otf`, `.cur`, `.ani`.

Anything else (`.js`, `.mjs`, `.html`, `.svg` scripts, `.exe`, `.sh`, `.wasm`, `.node`, …) is rejected. CSS/txt files are additionally scanned for script-like content (`<script`, `javascript:`, `expression(`, `behavior:`, `@import url(javascript|data:text/html)`) and rejected.

## 5. Limits

| Limit | Value |
| --- | --- |
| Max archive size (`.fmod` download/upload) | 15 MB |
| Max total uncompressed size | 15 MB (header sizes and actual sizes both checked) |
| Max entries | 200 |
| `manifest.id` | 2–41 chars |
| `manifest.description` | 2000 chars |
| Theme value length | 200 chars |

## 6. Path & safety validation

Rejected automatically:

- Absolute paths (`/…`, `\…`, `C:…`) and entries containing NUL bytes.
- Path traversal segments (`..`) anywhere in an entry name; `.` or empty segments.
- Backslash paths are normalized to `/` before checks.
- Symlinks/directories are skipped; extraction writes only validated entries, re-checking that each resolved destination stays inside the mod's own directory (`mods/<id>/`).
- Duplicate entries, missing `manifest.json`, invalid JSON, unknown `schemaVersion`, id collisions with built-ins.
- Remote URLs in any path field (all paths must be safe relative paths).
- Mods downloaded by URL must use `https:`; size limits are enforced from `content-length` and the actual buffer.

## 7. Install, activation, uninstall

- **Install from file** (`.fmod`/`.zip` picker) or **Install from URL** (HTTPS) in the Mods settings page; the archive is validated in memory before extracting to `<userData>/mods/<id>/`.
- Install index is stored at `<userData>/mods/mods.json` (atomic temp + rename).
- **Activate** sets `activeModId` in settings; the theme tokens and assets apply live.
- **Uninstall** removes the directory and index entry and resets `activeModId` if it was active. Built-in mods cannot be uninstalled or disabled.
- **Export** produces `<id>-<version>.fmod`.

## 8. Built-in mods

| id | Name | Character |
| --- | --- | --- |
| `feverdream-default` | FeverDream Midnight | Default dark glass, neon rose, crisp sounds, grid speed dial |
| `gx-neon` | Neon Rift | GX-inspired neon palette, punchy UI sounds, large speed dial |
| `paper-light` | Paper Light | High-contrast light theme, list speed dial |

Machine-readable gallery metadata: `https://www.feverdream.dev/mods/gallery.json` (`apps/site/mods/gallery.json`). The gallery is informational; v1 has no remote mod marketplace — mods are shared as `.fmod` files/links.
