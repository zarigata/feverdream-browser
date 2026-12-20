# Release Process

FeverDream ships signed installers from GitHub Actions on tag pushes (`v*`). Installers and `electron-updater` manifests are published to a GitHub Release and mirrored to `https://dl.feverdream.dev/releases` (GCS bucket `dl.feverdream.dev` behind Cloud CDN).

## 1. Versioning

- App version lives in `apps/desktop/package.json` (`version`, currently `0.1.0`). Electron-builder reads it for artifact names and update manifests.
- Semver: `MAJOR.MINOR.PATCH`, prerelease suffix optional (`0.2.0-beta.1`). Tags are `v` + version (`v0.1.0`, `v0.2.0-beta.1`).
- Prerelease tags (containing `-`) are marked as GitHub prereleases; electron-builder generates channel metadata with `generateUpdatesFilesForAllChannels: true`, and the `latest` channel still points to the newest non-prerelease stable manifest. Do not publish a stable tag with a higher version until you intend it to be the update target.
- Bump Electron/ECS in lockstep: check Castlabs ECS has a matching `v<version>+wvcus` build before bumping `electron` in `apps/desktop/package.json`. The app is pinned to Electron `45.5.0` because the latest 45.x ECS build is `v45.5.0+wvcus` (ECS tags lag upstream Electron patches).

## 2. Tag flow

```bash
# 1. Ensure main is green (ci.yml) and version is bumped/committed
# 2. Create and push the tag
git tag -a v0.1.0 -m "FeverDream 0.1.0"
git push origin v0.1.0
```

Pushing the tag triggers `.github/workflows/release.yml`:

1. **build** matrix (same as `build.yml`): `macos-latest` (arm64), `macos-15-intel` (x64), `windows-latest` (x64), `windows-11-arm` (arm64), `ubuntu-latest` (x64), `ubuntu-24.04-arm` (arm64).
   - `npm ci`, `npm run build:desktop`
   - optional `node apps/desktop/scripts/use-ecs.mjs` when `secrets.FEVERDREAM_USE_ECS` is set (see §3)
   - `npm run dist --workspace=@feverdream/desktop -- <--mac|--win|--linux> <--arm64|--x64> --publish never`
   - writes `SHA256SUMS-<artifact>.txt`, uploads workflow artifacts (`dmg`, `zip`, `exe`, `AppImage`, `deb`, `rpm`, `tar.gz`, `*.yml`, `*.blockmap`, checksums)
2. **release**: downloads all artifacts (merge-multiple), creates the GitHub Release with generated release notes via `softprops/action-gh-release@v2`, attaches every artifact.
3. **publish-cdn**: authenticates with Google Cloud using Workload Identity Federation (`GCP_WORKLOAD_IDENTITY_PROVIDER`, `GCP_SERVICE_ACCOUNT`) and copies artifacts with `gsutil` to:
   - `gs://dl.feverdream.dev/releases/` (canonical, served by electron-updater)
   - `gs://dl.feverdream.dev/releases/latest/` (short-lived mirror for direct download links on the website)
   - update manifests (`latest*.yml`) are re-copied with short `Cache-Control` so updaters see new versions promptly.
   - If `GCP_WORKLOAD_IDENTITY_PROVIDER` is empty the job skips upload with a notice.

Concurrency is grouped per tag (`release-<tag>`) with `cancel-in-progress: false`. The workflow requests `contents: write`; the CDN job additionally requests `id-token: write`.

Manual verification after a release:

```bash
curl -fsSL https://dl.feverdream.dev/releases/latest.yml | head -30       # Windows manifest
curl -fsSL https://dl.feverdream.dev/releases/latest-mac.yml | head -30   # macOS manifest
curl -fsSL https://dl.feverdream.dev/releases/latest-linux.yml | head -30 # Linux manifest
curl -fsSI https://dl.feverdream.dev/releases/latest/FeverDream-0.1.0-mac-arm64.dmg
```

## 3. Castlabs ECS (Widevine) and EVS

- Stock Electron has no Widevine. Release builds that need DRM use Castlabs **ECS** (`castlabs/electron-releases`, `+wvcus` tags, matching Electron major/minor/patch).
- Enable by setting repository secret/variable `FEVERDREAM_USE_ECS=1` (and optionally `ECS_VERSION`, `ECS_TAG`). The workflow runs `node apps/desktop/scripts/use-ecs.mjs` after `build:desktop`. The script:
  - downloads `https://github.com/castlabs/electron-releases/releases/download/v<ver>+wvcus/electron-v<ver>+wvcus-<platform>-<arch>.zip`,
  - extracts to `apps/desktop/.ecs/electron` and verifies the `version` file matches the Electron version,
  - writes `apps/desktop/electron-builder.ecs.yml` (`extends: ./electron-builder.yml`, `electronDist: .ecs/electron`),
  - appends `ELECTRON_OVERRIDE_DIST_PATH` (and `ECS_DIST_PATH`) to `$GITHUB_ENV`, which electron-builder honors when packaging.
- Failure behavior: download/verify failures warn and exit 0 (release falls back to stock Electron) **unless** `FEVERDREAM_REQUIRE_ECS=1`, which makes the job fail. Set `FEVERDREAM_REQUIRE_ECS=1` for DRM releases so you never silently ship non-Widevine builds.
- **VMP / EVS:** production Widevine playback on many services requires Castlabs **EVS** (Electron VMP Signing) — a paid Castlabs account with a signing token. VMP signing is a post-packaging step on the built app bundle/executable using Castlabs' EVS tooling/credentials (store them as CI secrets — e.g. `EVS_ACCOUNT`/`EVS_TOKEN`, or mount the EVS signing service token). Integrate it after electron-builder produces the unpacked app and before `dmg`/`zip`/`nsis` finalization, per Castlabs' current docs. Linux ships without VMP; document that some paid services may refuse playback there.
- `.ecs/` and `apps/desktop/electron-builder.ecs.yml` are generated; never commit them. The app's `components.whenReady()`/`components.start()` calls must be present in the main process for Widevine to initialize.

## 4. Signing secrets

Configure these in GitHub → Settings → Secrets and variables → Actions:

| Secret | Platform | Purpose |
| --- | --- | --- |
| `MAC_CSC_LINK` | macOS | Base64 `.p12` Developer ID Application cert (or URL/file path accepted by electron-builder) |
| `MAC_CSC_KEY_PASSWORD` | macOS | Password for the `.p12` |
| `APPLE_ID` | macOS | Apple ID for notarization |
| `APPLE_APP_SPECIFIC_PASSWORD` | macOS | App-specific password for notarization |
| `APPLE_TEAM_ID` | macOS | Developer Team ID |
| `WIN_CSC_LINK` | Windows | Base64 `.pfx` code-signing cert (or Azure Trusted Signing setup) |
| `WIN_CSC_KEY_PASSWORD` | Windows | Password for the `.pfx` |
| `FEVERDREAM_USE_ECS` | all | `1` to switch to Castlabs ECS |
| `FEVERDREAM_REQUIRE_ECS` | all | `1` to fail when ECS is unavailable |
| `ECS_VERSION` / `ECS_TAG` | all | Optional ECS version/tag override |
| `GCP_WORKLOAD_IDENTITY_PROVIDER` | release CDN | Full WIF provider resource name |
| `GCP_SERVICE_ACCOUNT` | release CDN | Deployer service account email (Storage Object Admin on `dl.feverdream.dev`) |
| `FIREBASE_SERVICE_ACCOUNT` | site deploy | JSON key for Firebase Hosting deploy service account (repo secret) |

Notes:

- Workflows map `WIN_CSC_LINK`/`WIN_CSC_KEY_PASSWORD` into electron-builder's `CSC_LINK`/`CSC_KEY_PASSWORD` on Windows and `MAC_CSC_*` on macOS.
- Without macOS/Windows secrets, builds succeed unsigned (macOS uses ad-hoc/none; notarization is skipped).
- Do **not** add secrets to pull-request-triggered workflows. `ci.yml` uses none.
- EVS/VMP credentials (if automated) are additional release-only secrets; keep them scoped to the `release.yml` environment.

## 5. GCS layout and CDN

Bucket `dl.feverdream.dev` (behind HTTPS Load Balancer + Cloud CDN + Google-managed cert; see [GCP_SETUP.md](GCP_SETUP.md)):

```
gs://dl.feverdream.dev/releases/
  FeverDream-0.1.0-mac-arm64.dmg
  FeverDream-0.1.0-mac-arm64.zip
  FeverDream-0.1.0-mac-arm64.zip.blockmap
  FeverDream-0.1.0-mac-x64.dmg
  FeverDream-0.1.0-win-x64.exe
  FeverDream-0.1.0-win-x64.exe.blockmap
  FeverDream-0.1.0-linux-x64.AppImage
  FeverDream-0.1.0-linux-x64.deb
  FeverDream-0.1.0-linux-x64.rpm
  FeverDream-0.1.0-linux-x64.tar.gz
  FeverDream-0.1.0-linux-arm64.*
  latest.yml                 # Windows NSIS manifest (electron-updater)
  latest-mac.yml             # macOS manifest
  latest-linux.yml           # Linux manifest
  SHA256SUMS-*.txt
  latest/                    # mirror of the newest release for website download links
    FeverDream-0.1.0-mac-arm64.dmg ...
    latest.yml latest-mac.yml latest-linux.yml
```

- `electron-updater` uses the generic provider configured in `electron-builder.yml`: `url: https://dl.feverdream.dev/releases`, `channel: latest`.
- Recommended cache policy: long cache for versioned binaries (`Cache-Control: public, max-age=31536000, immutable` if desired), short/no-cache for `latest*.yml` (release workflow re-uploads manifests with `max-age=60`; `/latest/` mirror uses `max-age=300`). Ensure the CDN doesn't serve stale manifests: set `Cache-Control: no-cache` or short TTL on `latest*.yml` paths in the LB/CDN config.
- Keep old versioned artifacts for rollback; `latest*` manifests always point to the newest release.
- CORS: electron-updater does not need CORS; if browser downloads read anything from `dl.`, allow `https://www.feverdream.dev` only.

## 6. Release checklist

- [ ] CI green on `main` (`ci.yml`), version bumped in `apps/desktop/package.json`.
- [ ] `node apps/desktop/scripts/use-ecs.mjs` (without `FEVERDREAM_USE_ECS`) prints skip; with `FEVERDREAM_USE_ECS=1` downloads and verifies ECS locally/CI.
- [ ] Tag pushed; `build` matrix succeeds on all six targets.
- [ ] GitHub Release created with all artifacts + `SHA256SUMS-*.txt`.
- [ ] `latest.yml`, `latest-mac.yml`, `latest-linux.yml` present on `dl.feverdream.dev/releases/` and in `releases/latest/`.
- [ ] `publish-cdn` succeeded (or intentionally skipped).
- [ ] Manual smoke: install on macOS (signed/notarized), Windows (SmartScreen/signature), Linux AppImage; check `feverdream://about` version and update check; Widevine test asset plays (ECS build); YouTube mini player; Drive sync on a test account; mod install/uninstall.
- [ ] Website download links (`/releases/latest/FeverDream-<version>-...`) resolve.
- [ ] If ECS/EVS or signing changed, update this doc and `docs/legal.md`.

## 7. Troubleshooting

| Symptom | Likely cause / fix |
| --- | --- |
| `use-ecs` warns "HTTP 404" | No ECS release for that exact Electron version/tag. Check `castlabs/electron-releases` tags; set `ECS_VERSION`/`ECS_TAG` to an available `+wvcus` build or align `electron` in `apps/desktop/package.json`. |
| macOS app blocked by Gatekeeper | Signing/notarization secrets missing or `CSC_LINK` invalid; check `codesign -dv --verbose=2` and notarization logs in the job. |
| Updater says no update after release | Check `latest*.yml` version/URL; CDN caching stale manifests; provider URL must match `https://dl.feverdream.dev/releases`. |
| Windows SmartScreen warning | Unsigned build or new cert reputation; verify `WIN_CSC_*` secrets and timestamping. |
| Linux packaging fails on macOS runner | Build Linux packages on Linux runners only. |
| `site.yml` skips deploy | `FIREBASE_SERVICE_ACCOUNT` secret missing; the workflow prints a skip notice instead of failing. |
