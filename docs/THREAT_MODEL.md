# Threat Model

Scope: FeverDream Browser desktop app (main process, preloads, renderers), local storage, optional Google Drive sync, Shields, mods, and the update channel. Website (`www.feverdream.dev`) and CDN (`dl.feverdream.dev`) are in scope only where they affect app integrity or user privacy.

## 1. Assets

| Asset | Sensitivity | Where it lives |
| --- | --- | --- |
| Master password & recovery code | Critical | User's head / paper only — never stored or transmitted |
| Vault key (VEK), derived KEK, record plaintext | Critical | Main-process memory while unlocked; VEK wrapped at rest |
| Password vault entries | Critical | Encrypted records in local SQLite (`vault.*` blobs) |
| Google OAuth refresh token | High | `safeStorage`-encrypted blob when keychain available; otherwise not persisted |
| Browsing history, bookmarks, open tabs, downloads | High | Local SQLite profile; encrypted bundle if sync enabled |
| Settings, mods, themes | Medium | Local JSON/files; encrypted bundle if sync enabled |
| Filter lists | Low | Local cache (integrity via SHA-256 where provided) |
| Update artifacts / manifests | High (integrity) | `dl.feverdream.dev` (GCS + CDN), verified by `electron-updater` |
| Release signing keys, GCP WIF, EVS credentials | Critical | CI secrets only — never in repo or artifacts |

## 2. Adversaries

| Adversary | Capability | Goal |
| --- | --- | --- |
| **Malicious website / web content** | Arbitrary HTML/JS in a tab, popups, navigation, permissions requests | Escape sandbox, read secrets, install malware, exfiltrate data, spoof UI |
| **Malicious mod author** | Crafts `.fmod` zip | Path traversal, overwrite app files, execute code, exfiltrate data |
| **Network attacker** | MITM on public Wi-Fi, DNS tampering, injected responses | Read/modify traffic, downgrade to HTTP, serve malicious updates |
| **Compromised or curious Google / Drive storage** | Sees OAuth metadata, email, stored files | Read synced passwords/history/bookmarks |
| **Another local user on shared machine** | Reads profile directory | Recover vault secrets, history, tokens |
| **Malicious release artifact / supply-chain attacker** | Tampered installer or npm dependency | Code execution on user machines |
| **Malicious filter list / update source** | Serves crafted filter lists | Break browsing, exploit parser, cause DoS |
| **Remote attacker against the site** | Tries to inject into www.feverdream.dev | Serve malicious downloads, phishing, steal OAuth data |

Explicitly **not** modeled as attackers (see §4): OS-level malware running as the user, physical hardware attackers with memory access, and nation-state platform compromise.

## 3. Trust boundaries

```
[ Web content: sandboxed renderer, untrusted ]
        │ narrow contextBridge preload (chrome / content)
        ▼
[ Chrome UI renderer: sandboxed, trusted-ish, no Node ]
        │ contextBridge IPC (validated in main)
        ▼
[ Main process: trusted computing base — holds keys, vault, sync, settings, DB ]
        │
        ├── Local storage (SQLite, files) — encrypted only for vault; OS user boundary
        ├── Keychain (safeStorage) — trusted OS primitive
        ├── Network: Drive API (untrusted storage, TLS), filter hosts, update CDN
        └── Update channel: signed metadata + artifacts
```

Key properties enforced at the boundaries:

1. **Web content → main:** only via preload-exposed methods. Main validates sender frames, URLs and payloads; no `eval`/dynamic remote code; `feverdream://` pages are local-only with strict CSP.
2. **Chrome renderer → main:** typed IPC channels; password vault and sync secrets never cross into the renderer in plaintext (renderer receives operation results and masked summaries). Renderer cannot ask main to export raw keys.
3. **Main → Drive:** only ciphertext bundles + minimal plaintext metadata. Decryption happens after download, on-device, with keys that never leave the device.
4. **Mods → engine:** declarative assets only; validated archive; copied to an isolated mods directory; CSP prevents remote loads; no script/HTML execution.
5. **Update CDN → install:** `electron-updater` verifies signatures/checksums; HTTPS to `dl.feverdream.dev`; code signing checked by OS on macOS/Windows.

## 4. Out of scope

- **OS compromise.** Malware running with the user's privileges can read the profile, keylog the master password, inject into the process, or dump memory while the vault is unlocked. `safeStorage` and hardened runtime raise cost but cannot defeat an owned OS. E2E-encrypting the entire profile is not a v1 goal (sync bundles cover cross-device confidentiality).
- **Memory inspection.** The vault is unlocked in main-process memory during use. JavaScript/Node runtimes cannot guarantee perfect zeroization; best-effort zeroing on lock is implemented.
- **Physical/hardware attacks** (cold-boot, DMA, evil maid on a device) are out of scope.
- **Side channels** (timing, power, speculative execution) are out of scope.
- **Chromium 0-days.** A renderer escape in Chromium itself is patched by tracking Electron/Chromium security releases; FeverDream's own guards complement but do not replace Chromium's sandbox.
- **Google account compromise.** If the user's Google account is taken over, the attacker can delete or corrupt (but not read) synced bundles because they lack the master password. Availability attacks on Drive are out of scope.
- **Abuse of features against third-party terms.** Ad blocking / privacy features are not intended to bypass paywalls, DRM or authentication; DRM content plays via Widevine/ECS under provider terms.
- **Availability of third-party services** (Google Drive, filter hosts, OAuth verification). Loss of Drive access can remove `appDataFolder` data; users should keep encrypted backups.
- **Linux DRM.** No VMP on Linux; paid streaming services may refuse playback.
- **Fingerprint resistance** is best-effort (optional noise in aggressive mode), not anonymity-network grade. No Tor.

## 5. Mitigations by threat

| Threat | Mitigations |
| --- | --- |
| Malicious web content escaping renderer | Sandbox, contextIsolation, no nodeIntegration, narrow preload, validate IPC sender/payloads, deny-by-default permissions, navigation/window-open guards, CSP on internal pages, Electron fuses, ASAR integrity |
| Malicious mod | ZIP validator (traversal, symlink, size/entry limits, MIME allowlist), declarative schema only, no arbitrary JS, isolated mods dir, CSP blocks remote assets |
| Network attacker | HTTPS-first, HSTS-style upgrade, strict cert handling, DoH default, signed updates over TLS, filter list SHA-256 pins, referrer trimming |
| Drive storage compromise | End-to-end envelope encryption (Argon2id → HKDF → AES-256-GCM), distinct AAD per field, no plaintext secrets in Drive, per-device bundles |
| OAuth token theft | PKCE S256, loopback only, minimal scopes, access token memory-only, refresh token in OS keychain, revocation on disconnect, user-visible connected account email |
| Shared-machine local attacker | Vault encrypted at rest, safeStorage/refuse `basic_text`, auto-lock + lock on sleep/screen-lock, clipboard clear, private windows non-persistent, no master password stored |
| Supply-chain / release tampering | CI from tagged source, least-privilege workflows, no long-lived cloud keys (WIF), code signing + notarization, electron-updater signature checks, SHA256SUMS artifacts, Dependabot + review |
| Filter list poisoning | HTTPS fetch, ETag, SHA-256 pin verification where provided, bounded parser inputs, fallback to previous cache on error |
| Site compromise | Static site, strict CSP (`script-src 'self'`), no third-party scripts or analytics, Firebase Hosting, no user input processing, downloads served from separate CDN domain |
| Forced unlock / coercion | Not addressed (no duress mode in v1) |
| Data loss (forgotten password) | Recovery code slot; documented prominently; no backdoor recovery |

## 6. Assumptions

- The user's OS keychain (`safeStorage`) is trustworthy when it reports a real backend (Keychain / DPAPI / libsecret). When it reports `basic_text`, FeverDream treats it as unavailable.
- Node.js/Electron/npm dependencies are obtained from their official registries; `package-lock.json` is committed and CI uses `npm ci`.
- System clock is approximately correct (for token and certificate expiry).
- Users keep their master password and recovery code safe and back up important data.

## 7. Audit status

- **No third-party security audit has been performed yet.** Crypto golden-vector tests, tamper tests and sync merge tests exist; this document is the current written model.
- Before a 1.0/production marketing claim: commission an external review of `packages/crypto`, vault storage, OAuth/token handling, IPC boundaries and the mod validator; publish the report summary.
- Report suspected vulnerabilities privately — see [SECURITY.md](SECURITY.md).
