<div align="center">

<img src="apps/site/logo.svg" alt="FeverDream" width="96" />

# FeverDream Browser

**A lightweight, private, deeply customizable Chromium browser.**

Shields · Zero-knowledge password vault · Encrypted Google Drive sync · Opera GX-style mods, themes, and sounds · YouTube mini player · Real resource control.

[www.feverdream.dev](https://www.feverdream.dev) · [Download](https://github.com/zarigata/feverdream-browser/releases/latest) · [Privacy](https://www.feverdream.dev/privacy) · [Security](https://www.feverdream.dev/security) · [Threat model](docs/THREAT_MODEL.md)

</div>

---

FeverDream is built on Electron 45 with Castlabs ECS for Widevine, so it ships a real Chromium engine with proper DRM support without dragging a custom browser fork behind it. Shields use `@ghostery/adblocker-electron` (network + cosmetic filtering at `document-start`), and the password vault is end-to-end: Argon2id derives the master key, HKDF splits it into a KEK/VEK pair, and every record is sealed with AES-256-GCM. Bundles sync straight into your Google Drive `appDataFolder` — FeverDream never operates a backend.

The chrome itself is hand-crafted: a frameless window with OS-aware titlebar (native traffic lights on macOS, custom wordmark + min/max/close on Windows/Linux), subtle `backdrop-filter` glass across the tabstrip / toolbar / sidebar / popovers, and an always-on-top mini player for YouTube and other media.

## Repository layout

```
apps/
  desktop/    @feverdream/desktop — Electron main + preload + chrome renderer (the browser)
  site/       @feverdream/site    — www.feverdream.dev static site (Firebase Hosting)
packages/
  crypto/     @feverdream/crypto  — Argon2id, HKDF, AES-256-GCM, base64url helpers
  sync-core/  @feverdream/sync-core — CRDT-ish vault merge engine + Drive bundle format
docs/         Engineering notes (build, release, threat model, privacy, security, mods format)
.github/      Workflows: ci.yml, build.yml, release.yml, site.yml + issue/PR templates
firebase.json Hosting config for www.feverdream.dev
```

## Prerequisites

| Tool | Version | Notes |
| --- | --- | --- |
| Node.js | **22 LTS or 24** | Everything (dev, build, test, site) |
| npm | 10+ (bundled) | Workspaces install/scripts. **Use npm** — `package-lock.json` is the source of truth |
| Platform build tools | macOS: Xcode CLT · Windows: nothing beyond Node · Linux: build-essentials | Packaging only |

No Python, no Chromium checkout, no self-hosted browser build. Electron binaries are downloaded by the `electron` npm package and cached under `~/.cache/electron`.

## Install

```bash
git clone https://github.com/zarigata/feverdream-browser.git
cd feverdream-browser
npm ci                 # exact lockfile; mirrors CI
```

## Common scripts (repo root)

| Command | What it does |
| --- | --- |
| `npm run dev` | Desktop app in dev mode (`tsx apps/desktop/scripts/dev.mjs`) |
| `npm run typecheck` | `tsc --noEmit` across all workspaces |
| `npm test` | `vitest run` — crypto vectors + sync-core merge |
| `npm run build:desktop` | Main + preloads (esbuild → CJS) + chrome renderer (Vite) |
| `npm run build:site` | Static site → `apps/site/dist/` |
| `npm run build` | `build:desktop` + `build:site` |
| `npm run dist` | `electron-builder --config electron-builder.yml` → `apps/desktop/release/` |

CI mirrors this on every PR (`.github/workflows/ci.yml`) and every tag (`release.yml`).

## Releases

Versions live in `apps/desktop/package.json`. Pushing a tag like `v0.2.0` triggers the release workflow:

1. **build matrix** — `macos-latest` (arm64), `macos-15-intel` (x64), `windows-latest` (x64), `windows-11-arm` (arm64), `ubuntu-latest` (x64), `ubuntu-24.04-arm` (arm64). Each runner installs deps, optionally swaps in Castlabs ECS for Widevine (`FEVERDREAM_USE_ECS=1`), and runs `electron-builder`. Output: `dmg`, `zip`, `exe`, `AppImage`, `deb`, `rpm`, `tar.gz` plus `SHA256SUMS-<artifact>.txt`.
2. **release** — downloads all artifacts, creates the GitHub Release with auto-generated notes, attaches every file.
3. **publish-cdn** — mirrors to `gs://dl.feverdream.dev/releases/` (and `/releases/latest/`) for `electron-updater` and the website. Skipped if no Workload Identity Federation secret is configured.

Full details in [docs/release.md](docs/release.md). The current `latest` release is at [github.com/zarigata/feverdream-browser/releases/latest](https://github.com/zarigata/feverdream-browser/releases/latest).

## Privacy at a glance

- **No FeverDream backend.** Sync, when enabled, goes device ↔ Google Drive `appDataFolder`. OAuth token exchange is direct.
- **No telemetry, no analytics, no crash uploads.** Filter list fetches hit only `easylist.to`, `pgl.yoyo.org`, `malware-filter.gitlab.io` and `raw.githubusercontent.com` (uBlock `uAssets`).
- **No ID sent to update host.** `dl.feverdream.dev` only sees your current version, OS, arch and channel — needed to deliver signed updates.
- **Shields defaults.** Tracker/ad blocking, HTTPS-first, DoH (`cloudflare-dns.com/dns-query` by default), referrer trimming, third-party cookie blocking, fingerprint noise.
- **Local-first.** History, bookmarks, tabs, downloads, vault, settings, themes, mods all live in the local profile (SQLite + JSON). They only leave the device when *you* enable sync.

The full threat model and what each component protects against is in [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md).

## Engineering docs

- [Build](docs/build.md) — toolchain, output layout, native adblock fallback
- [Release process](docs/release.md) — versioning, ECS/Widevine, CDN mirror
- [Threat model](docs/THREAT_MODEL.md) — adversaries, mitigations, sync invariants
- [Privacy overview](docs/PRIVACY.md) — what never leaves the device
- [Security](docs/SECURITY.md) — disclosure policy
- [Mods format](docs/mods-format.md) — `.fmod` package spec
- [GCP setup](docs/GCP_SETUP.md) — Cloud project, OAuth, Cloud Storage, CDN
- [Legal](docs/legal.md) — license, third-party notices

## Contributing

PRs welcome. Open an issue first for anything beyond a small fix. CI runs typecheck + tests + builds the desktop + site, so a green PR is a releaseable PR.

## License

[MPL-2.0](https://www.mozilla.org/en-US/MPL/2.0/) — file an issue if you need something else.
