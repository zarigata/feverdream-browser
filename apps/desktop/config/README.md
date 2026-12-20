# Desktop app config

This directory ships with the app and is copied into `apps/desktop/dist/config/` at build time. Files here are read-only defaults that ship inside the bundle; the main process can read them via `path.join(app.getAppPath(), 'config', '…')`.

| File | Purpose |
| --- | --- |
| `defaults.json` | Fallback defaults for settings when no user profile exists yet (theme, search engine, home page, etc.). The user profile always wins once it has a value |
| `feature-flags.json` | Build-time feature toggles (`enableSync`, `enableModsGallery`, `enableResourceMonitor`). Read at startup, baked into the bundle |
| `endpoints.json` | Public endpoint URLs (`apiBaseUrl`, `oauthClientId`, `updateFeed`, `filterListMirrors`) so they can be swapped between staging/prod without rebuilding source |

User-specific data does NOT live here — that's in the per-user profile (`app.getPath('userData')`). This dir is the build-time overlay only.

Add new files here as needed; remember they're checked into git and shipped in every release.
