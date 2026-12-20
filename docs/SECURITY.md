# Security Policy

FeverDream Browser is a privacy-first desktop browser. We welcome reports from security researchers and will credit valid findings.

## Reporting a vulnerability

**Please do not open public issues for security vulnerabilities.**

- Preferred: GitHub Security Advisories → *Report a vulnerability* on the repository Security tab.
- Email: `security@feverdream.dev` (PGP key available on request).
- Include: affected version + OS/arch, component, reproduction steps or proof-of-concept, impact assessment, and any suggested fix.

We aim to:

| Stage | Target |
| --- | --- |
| Acknowledge report | 72 hours |
| Initial assessment / severity | 7 days |
| Fix or mitigation for high/critical | 90 days |
| Coordinated disclosure | after fix is shipped, agreed with reporter |

Please give us a reasonable window before public disclosure. We do not operate a paid bounty at this stage, but we will credit reporters (unless you prefer otherwise) in the release notes and advisories.

## Supported versions

| Version | Supported |
| --- | --- |
| `0.1.x` (preview) | Yes — fixes on the latest preview release only |
| Older previews | No |

Preview builds track a specific Electron major (currently 45.x). Security fixes that require a Chromium major bump ship in the next release on the current ECS/Electron line.

## Security summary

The full design is in [THREAT_MODEL.md](THREAT_MODEL.md). Highlights:

### Process isolation & shell hardening

- Every `WebContentsView` (chrome UI and each tab) runs with `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, `webSecurity: true`, `allowRunningInsecureContent: false`, and no remote module.
- Preloads expose only narrow, typed methods via `contextBridge`; raw `ipcRenderer`, Node APIs and keys never reach page context.
- Internal pages are served from the privileged `feverdream://` scheme with strict CSP and no remote scripts/content.
- Permissions (camera, microphone, geolocation, notifications, clipboard, MIDI, …) are denied by default, prompted per origin, persisted per origin and editable in Settings.
- `will-navigate` / `will-redirect` guards; deny-by-default `setWindowOpenHandler`; external-protocol allowlist (`mailto:`, `tel:`, `magnet:`); strict certificate error handling.
- Private windows use a non-persistent in-memory session.
- Electron fuses: `RunAsNode` disabled, `NODE_OPTIONS` and CLI inspector arguments disabled, `OnlyLoadAppFromAsar` and ASAR integrity validation enabled, cookie encryption enabled.

### Cryptography (`packages/crypto`)

- **KDF:** Argon2id (hash-wasm) on the NFKC-normalized master password; 16-byte salt; default m=64 MiB, t=3, p=1, 32-byte output. Parameters are validated against ceilings (e.g. ≤ 1 GiB, ≤ 64 iterations, ≤ 8 lanes) before use.
- **Key separation:** HKDF-SHA256 with distinct info labels (`fd/v1/vault-unlock` → KEK, `fd/v1/auth` → local verification proof that never leaves the device).
- **Vault key:** random 256-bit VEK, wrapped by KEK with AES-256-GCM (96-bit nonce, AAD `fd/v1/wrap:<vaultId>`).
- **Recovery:** random 256-bit recovery code (BIP39-style word encoding) → Argon2id → second wrapping key for the VEK. Recovery does not re-encrypt records.
- **Records:** each record/field encrypted under VEK with AES-256-GCM, fresh 96-bit nonce, AAD `fd/v1:<collection>:<recordId>:<field>:<version>`.
- **Golden vectors and negative tests:** wrong password, wrong AAD, tampered ciphertext/tag and tampered KDF params must all fail closed (`packages/crypto` tests).
- Keys are zeroed on lock; vault logic and plaintext secrets stay in the main process.

### Zero-knowledge sync

- Google Drive is treated as untrusted storage. Only ciphertext bundles (plus plaintext vault metadata: schema, vault id, salt, KDF params, wrapped VEK, recovery slot) are uploaded to the hidden `appDataFolder`.
- OAuth 2.0 authorization code + PKCE S256, public desktop client (no client secret), loopback redirect `http://127.0.0.1:<random>/callback` opened in the system browser. Scopes: `openid email profile https://www.googleapis.com/auth/drive.appdata`.
- Access tokens are held in memory only. Refresh tokens are encrypted with Electron `safeStorage` (OS keychain); if the OS backend is unavailable (e.g. Linux `basic_text`), tokens are not persisted and the user re-authenticates.
- Per-device bundle files (each device writes only its own file), per-record version vectors/Lamport clocks, tombstones with retention, and conflict copies for concurrent password edits.

### Safe storage at rest

- Session unlock cache uses `safeStorage.encryptStringAsync`. On Linux, if `safeStorage` reports `basic_text`, FeverDream refuses to persist the key and prompts for the master password each launch.
- Vault auto-locks after an idle timeout and on system sleep / screen lock. Clipboard entries for copied passwords are cleared after a timeout.

### Updates & distribution

- macOS builds are signed with a Developer ID and notarized; Windows builds are Authenticode-signed; Linux packages are built deterministically from tagged source in CI.
- `electron-updater` checks the generic provider at `https://dl.feverdream.dev/releases` and verifies update metadata and payload before applying.
- Release pipeline uses OIDC (Workload Identity Federation) to GCS — no long-lived cloud keys in repository secrets. GitHub Actions use least-privilege `permissions` and no secrets in pull-request workflows.
- CI builds SHA-256 checksums (`SHA256SUMS-<platform>.txt`) for published artifacts.

### Mods & Shields

- Mods are declarative (theme tokens, images, audio, fonts, cursor, splash). No JavaScript execution; no remote resources. `.fmod` ZIP validation rejects absolute paths, `..` traversal, symlinks, oversized archives/entries and disallowed extensions. See [mods-format.md](mods-format.md).
- Filter lists are pinned by SHA-256 where provided; updates use ETag and are validated before use.

## Security limitations

- **Not yet audited.** The v0.1 preview has had internal review and test coverage but no third-party security audit. Do not market or deploy it as enterprise-grade until an audit is complete.
- Master password + recovery code loss means permanent data loss — by design, no backdoor.
- Local OS compromise (malware with your user privileges, keyloggers, memory inspection of an unlocked session) is out of scope; see [THREAT_MODEL.md](THREAT_MODEL.md).
- Widevine on Linux has no VMP signing; some DRM services may refuse playback.
