# FeverDream Browser

**The lightweight, private browser that feels like yours.** — [www.feverdream.dev](https://www.feverdream.dev)

FeverDream is a free, open-source (MPL-2.0) Chromium-based desktop browser built with Electron 45, React and TypeScript. It combines Brave-style privacy (Shields, HTTPS-first, DoH, private windows), a zero-knowledge password vault synced to your own Google Drive, and Opera GX-style customization (themes, mods, sounds) with genuine resource controls.

> **Status: v0.1 preview.** The architecture, crypto, sync core, native adblock addon, packaging, CI and website are in place and under active development. APIs and storage formats may change before 1.0. The vault cryptography has not yet received a third-party audit — see [docs/SECURITY.md](docs/SECURITY.md) and [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md).

## Features

- **Shields** — network + cosmetic ad/tracker blocking via Brave's `adblock-rust` (N-API addon, MPL-2.0) with a pure-TS Ghostery fallback. EasyList, EasyPrivacy, Peter Lowe, uBlock Badware by default; per-site levels (off/standard/aggressive), live counters, scriptlets at document-start, HTTPS-first, DoH, third-party cookie blocking, referrer trimming, optional fingerprint noise.
- **Zero-knowledge Google Drive sync** — encrypted bundles in your own Drive `appDataFolder`. Bookmarks, passwords, settings, mods, and opt-in history/open tabs. Master password → Argon2id → HKDF → AES-256-GCM; Google only sees ciphertext.
- **Password vault** — Argon2id master password, printable recovery code, auto-lock, safeStorage session cache, strong password generator, CSV import/export, encrypted backup, isolated-world autofill.
- **Mods, themes & sounds** — declarative `.fmod` packages (theme tokens, wallpapers, icons, cursor, splash, sounds, music). No arbitrary JS. Built-in: FeverDream Midnight, Neon Rift, Paper Light.
- **YouTube mini player & Media Hub** — in-app corner mini player and floating always-on-top window; per-tab now-playing controls and per-site audio muting.
- **Sidebar apps** — pin YouTube, YouTube Music, WhatsApp, Discord, Gmail, Calendar, Drive, ChatGPT in isolated session partitions.
- **Resource control** — live per-tab RAM/CPU monitor, Hot Tabs Killer, automatic tab sleeping, background throttling, low-memory mode.
- **Hardened shell** — sandboxed renderers, context isolation, strict CSP on `feverdream://` pages, per-origin permissions, Electron fuses, signed auto-updates.
- **Privacy** — no telemetry, no analytics, no account.

## Quickstart

Prerequisites: **Node.js 22 or 24 LTS** and **npm** (npm workspaces; no pnpm, no Rust required for the default build).

```bash
git clone https://github.com/feverdream/feverdream.git
cd feverdream
npm install
npm run dev            # run the desktop app in development
```

Build installers:

```bash
npm run build:desktop  # dist/main/*.cjs, dist/renderer, dist/assets, dist/config
npm run dist           # electron-builder → apps/desktop/release/ (use -- --mac|--win|--linux)
```

Test and typecheck:

```bash
npm test               # vitest (crypto vectors, sync-core merge, etc.)
npm run typecheck      # TypeScript across workspaces
npm run build:site     # www.feverdream.dev → apps/site/dist
```

Optional:

- **Widevine (Castlabs ECS):** `FEVERDREAM_USE_ECS=1 node apps/desktop/scripts/use-ecs.mjs` before packaging — see [docs/release.md](docs/release.md).
- **Native adblock-rust addon:** `cd native/adblock && npm install && npm run build` (Rust toolchain required).

Full build instructions: [docs/build.md](docs/build.md).

## Repository layout

```
apps/
  desktop/            Electron app (main, preloads, React chrome renderer)
    src/main/           shell, tabs, shields, vault, sync, mods, media, updater
    src/preload/        minimal preload bridges (chrome + content)
    src/renderer/       React UI + feverdream:// pages
    assets/ config/     icons, default sounds, filters/mods defaults
    scripts/            build.mjs, dev.mjs, use-ecs.mjs, gen-icons.mjs
    electron-builder.yml
  site/               Static site for www.feverdream.dev (zero deps)
packages/
  crypto/             Argon2id, HKDF, AES-256-GCM, recovery keys, golden vectors
  sync-core/          record schema, version vectors, merge/tombstones
native/adblock/       Rust N-API adapter for adblock-rust (optional, MPL-2.0)
docs/                 SECURITY, THREAT_MODEL, PRIVACY, mods-format, build, release, legal, GCP_SETUP
.github/workflows/    ci.yml, build.yml, release.yml, site.yml
firebase.json         Firebase Hosting → apps/site/dist (www.feverdream.dev)
```

## Roadmap

See the milestones in the plan. In short: M0 shell spike → M1 tabs/sessions → M2 shields/hardening → M3 vault + Drive sync → M4 mods/resource control → M5 media/sidebar → M6 packaging/CI → M7 site, OAuth brand verification, v1.0.0.

Out of scope for v1: Brave Rewards/Wallet/VPN/News/Leo, Chrome Web Store extensions, mobile apps, Tor private windows, bandwidth limiter.

## Documentation

- [docs/build.md](docs/build.md) — prerequisites, per-platform builds, ECS/Widevine, debugging
- [docs/release.md](docs/release.md) — signing secrets, ECS/EVS, GCS/CDN layout, updates, versioning
- [docs/GCP_SETUP.md](docs/GCP_SETUP.md) — Google Cloud project, Drive API, OAuth consent & brand verification, Firebase Hosting, Cloud CDN, WIF
- [docs/SECURITY.md](docs/SECURITY.md) — reporting policy and security summary
- [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md) — assets, adversaries, boundaries, out of scope
- [docs/PRIVACY.md](docs/PRIVACY.md) — what leaves the device and why
- [docs/mods-format.md](docs/mods-format.md) — `.fmod` archive format and validation rules
- [docs/legal.md](docs/legal.md) — licenses, trademarks, codecs, Widevine, OAuth requirements

## License & attribution

FeverDream is licensed under **MPL-2.0**. The Shields native engine wraps Brave Software's **adblock-rust** (MPL-2.0); the pure-TS fallback is **@ghostery/adblocker** (MPL-2.0). Electron/Chromium are BSD-style; React, Vite, esbuild, hash-wasm, adm-zip, lucide-react and electron-updater retain their own licenses. FeverDream is an independent project and is not affiliated with Brave, Google, Opera, YouTube or Castlabs. See [docs/legal.md](docs/legal.md).

Security: please report vulnerabilities privately — see [docs/SECURITY.md](docs/SECURITY.md).
