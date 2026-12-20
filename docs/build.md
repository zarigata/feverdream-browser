# Building FeverDream

## Prerequisites

| Tool | Version | Required for |
| --- | --- | --- |
| Node.js | **22 LTS or 24** | Everything (dev, build, tests, site) |
| npm | 10+ (bundled with Node) | Workspaces install/scripts. **Do not use pnpm/yarn** — `package-lock.json` is the source of truth |
| Git | any recent | Checkout |
| Rust + cargo | stable | **Optional** — only to build the native Brave `adblock-rust` N-API addon (`native/adblock`). The app falls back to the pure-TS `@ghostery/adblocker` engine when absent |
| Platform build tools | macOS: Xcode CLT; Windows: none beyond Node (NSIS downloaded by electron-builder); Linux: standard build libs for electron-builder | Packaging only |

No Python, no Chromium checkout, and no self-hosted browser build is needed. Electron binaries are downloaded by the `electron` npm package (cached in `~/.cache/electron` / `~/.electron`).

## Install

```bash
git clone https://github.com/feverdream/feverdream.git
cd feverdream
npm install            # or: npm ci  (exact lockfile; used in CI)
```

Workspaces: `apps/desktop` (`@feverdream/desktop`), `apps/site` (`@feverdream/site`), `packages/crypto`, `packages/sync-core`, `native/adblock` (`@feverdream/adblock-native`).

## Common scripts (repo root)

| Command | What it does |
| --- | --- |
| `npm run dev` | Desktop app in dev mode (`tsx apps/desktop/scripts/dev.mjs`) |
| `npm run typecheck` | `tsc --noEmit` across all workspaces |
| `npm test` | `vitest run` (crypto vectors, sync-core merge, etc.) |
| `npm run build:desktop` | Builds main + preloads (esbuild → CJS) and chrome renderer (Vite), then copies `assets/` and `config/` into `apps/desktop/dist/` |
| `npm run build:site` | Copies `apps/site` static files → `apps/site/dist/` (zero dependencies) |
| `npm run dist` | `electron-builder --config electron-builder.yml` → `apps/desktop/release/` |
| `npm run build` | `build:desktop` + `build:site` |
| `npm run dev --workspace=@feverdream/site` | Static dev server on `http://localhost:4173` |

### Desktop build outputs (`apps/desktop/dist/`)

```
dist/
├── main/
│   ├── index.cjs       # main process entry (package.json "main" / extraMetadata)
│   ├── chrome.cjs      # chrome UI preload
│   └── content.cjs     # tab web-content preload
├── renderer/           # Vite build of React chrome UI (index.html + assets)
├── assets/             # icons, logo, default sounds
└── config/             # default filter/mods config
```

`apps/desktop/scripts/build.mjs` wipes `dist/` first, builds with esbuild (`platform: node`, `format: cjs`, target `node24`, externals: `electron`, `original-fs`, `node:*`) and Vite, then copies static assets.

### Site build (`apps/site/dist/`)

`scripts/build.mjs` copies the whitelisted static files (`index.html`, `privacy.html`, `terms.html`, `security.html`, `docs.html`, `404.html`, `styles.css`, `app.js`, `robots.txt`, `sitemap.xml`, `favicon.svg`, `logo.svg`, `og-image.svg`, plus `mods/` and `.well-known/` if present). No framework, no bundler, no npm dependencies.

## Native adblock addon (optional)

Brave's `adblock-rust` is wrapped as a small N-API crate in `native/adblock`:

```bash
# Rust toolchain required (rustup.rs)
cd native/adblock
npm install --no-audit --no-fund
npm run build          # napi build --release → native/adblock/*.node
npm test               # smoke test
```

If the `.node` addon is missing or fails to load for the current platform/arch, `ShieldsService` uses the pure-TypeScript Ghostery engine. Build the addon per target platform/arch in CI when you want the native engine in release artifacts.

## Packaging per platform

`electron-builder.yml` targets:

| Platform | Targets | Arch | Artifact name |
| --- | --- | --- | --- |
| macOS | `dmg`, `zip` | `arm64`, `x64` | `FeverDream-<ver>-mac-<arch>.<ext>` |
| Windows | `nsis` | `x64`, `arm64` | `FeverDream-<ver>-win-<arch>.exe` |
| Linux | `AppImage`, `deb`, `rpm`, `tar.gz` | `x64`, `arm64` | `FeverDream-<ver>-linux-<arch>.<ext>` |

Examples:

```bash
# macOS arm64 locally (unsigned unless CSC_LINK etc. are set)
npm run dist --workspace=@feverdream/desktop -- --mac --arm64 --publish never

# Windows x64 (run on Windows)
npm run dist --workspace=@feverdream/desktop -- --win --x64 --publish never

# Linux x64 AppImage + deb + rpm + tar.gz (run on Linux)
npm run dist --workspace=@feverdream/desktop -- --linux --x64 --publish never
```

Notes:

- `npm run dist` in the workspace runs `node scripts/build.mjs && electron-builder --config electron-builder.yml`, so it always rebuilds the JS first.
- Output goes to `apps/desktop/release/`. Update manifests (`latest.yml`, `latest-mac.yml`, `latest-linux.yml`) and `.blockmap` files are generated for the generic provider (`https://dl.feverdream.dev/releases`).
- macOS builds use `hardenedRuntime: true` with `build/entitlements.mac.plist` / `build/entitlements.mac.inherit.plist`; notarization requires `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` plus a Developer ID cert (`CSC_LINK`/`CSC_KEY_PASSWORD`).
- Windows signing uses `CSC_LINK`/`CSC_KEY_PASSWORD` (CI maps `WIN_CSC_LINK`/`WIN_CSC_KEY_PASSWORD`). Without certs, builds succeed unsigned.
- Linux packaging on macOS/Windows is not supported by electron-builder — use a Linux runner. `deb` depends: `libgtk-3-0 libnotify4 libnss3 libxss1 libxtst6 xdg-utils libatspi2.0-0 libuuid1 libsecret-1-0`.
- Icons: regenerate with `node apps/desktop/scripts/gen-icons.mjs` (pure Node, no deps) → `build/icon.png` (512), `assets/icon.png` (256), `assets/logo.svg`. `build/icon.svg` is kept as vector source/placeholder. electron-builder derives `.icns`/`.ico` from `build/icon.png`.

### Icons / build resources

`apps/desktop/build/` is the electron-builder `buildResources` directory: `icon.png`, `icon.svg`, `entitlements.mac.plist`, `entitlements.mac.inherit.plist`. It is gitignored in this repo snapshot (`apps/desktop/build/` is in `.gitignore`) — if you use a fresh clone and the directory is missing, run `node apps/desktop/scripts/gen-icons.mjs` (and restore the two plists from git history or recreate them). Adjust `.gitignore` if you want build resources tracked.

## Widevine / Castlabs ECS

Stock Electron has no Widevine CDM. To package with Castlabs ECS (`+wvcus` builds):

```bash
FEVERDREAM_USE_ECS=1 node apps/desktop/scripts/use-ecs.mjs
# then package as usual: electron-builder honors ELECTRON_OVERRIDE_DIST_PATH,
# or pass --config electron-builder.ecs.yml (generated with electronDist: .ecs/electron)
npm run dist --workspace=@feverdream/desktop -- --mac --arm64 --publish never
```

What the script does:

1. Reads the Electron version from `node_modules/electron/package.json` (override with `ECS_VERSION`; full tag override with `ECS_TAG`, default `v<ver>+wvcus`).
2. Determines `platform-arch` from `ECS_PLATFORM`/`ECS_ARCH` → `npm_config_platform`/`npm_config_arch` → `process.platform`/`process.arch`.
3. Downloads `https://github.com/castlabs/electron-releases/releases/download/v<ver>+wvcus/electron-v<ver>+wvcus-<platform>-<arch>.zip`.
4. Extracts to `apps/desktop/.ecs/electron`, verifies the zip's `version` file base version matches Electron, writes `apps/desktop/electron-builder.ecs.yml`, and prints/exports `ECS_DIST_PATH` and `ELECTRON_OVERRIDE_DIST_PATH` (to `$GITHUB_ENV` when set).
5. Without `FEVERDREAM_USE_ECS=1` it prints a skip and exits 0. If download/verification fails it warns and exits 0 (falling back to stock Electron) unless `FEVERDREAM_REQUIRE_ECS=1`, in which case it exits 1.

`.ecs/` and `electron-builder.ecs.yml` are generated artifacts; add them to your local `.gitignore` if not already ignored (this repo's root `.gitignore` does not list them yet — **do not commit generated ECS files**). `apps/desktop/src/main` should call `components.whenReady()`/`components.start()` when the ECS module is present (see plan §2 and `docs/release.md`). Linux ECS ships without VMP signing.

## Debugging

- **Dev mode:** `npm run dev` — starts Vite dev server for the renderer and Electron with the main process bundled/watched via `tsx`. Open DevTools for the chrome renderer from the app menu or `openChromeDevTools`. For tab pages, right-click → Inspect (opens a DevTools window for that `WebContentsView`).
- **Main process logs:** written by `src/main/logger.ts` to the user-data logs directory (and stdout in dev).
- **Renderer build issues:** run `npm run build:desktop` to see esbuild/Vite errors without launching Electron; `vite.config.ts` lives in `apps/desktop/`.
- **Type errors:** `npm run typecheck`; renderer has its own `tsconfig.renderer.json`.
- **Tests:** `npx vitest run path/to/test` for a single file; `npm test` for all.
- **Site locally:** `npm run dev --workspace=@feverdream/site` (port 4173) or `npm run build:site` and serve `apps/site/dist` with any static server. Clean URLs (`/docs`) resolve to `docs.html` via the dev server and Firebase `cleanUrls`.
- **Profile reset:** remove the FeverDream user-data directory (`~/Library/Application Support/FeverDream`, `%APPDATA%\FeverDream`, `~/.config/FeverDream`). This deletes local vault data — back up first.
- **Linux headless/CI:** run under `xvfb-run -a npm run dev` if you need a display for smoke tests. GPU/sandbox flags may be required in containers.
