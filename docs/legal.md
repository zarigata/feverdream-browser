# Legal, Licensing & Compliance Notes

This is an engineering checklist for maintainers, not legal advice. Review with counsel before commercialization.

## 1. Project license

- FeverDream source code and original assets: **Mozilla Public License 2.0 (MPL-2.0)** (`package.json` `"license": "MPL-2.0"`). Include the `LICENSE` file and keep MPL notices in modified files.
- MPL-2.0 is file-level copyleft: you may combine with proprietary code, but modifications to MPL-covered files must be made available under MPL-2.0. Redistributing binaries requires passing along source (including any modifications) and license notices.

## 2. Third-party components & attributions

| Component | License | Notes |
| --- | --- | --- |
| Electron / Chromium / Node.js | BSD-style / MIT / BSD | Chromium's `LICENSE` and third-party credits apply; include them in the app's license/about page. |
| React, React DOM | MIT | |
| Vite, esbuild, TypeScript, vitest, tsx | MIT / Apache-2.0 (TypeScript) | Build-only dependencies. |
| **Brave adblock-rust** (`native/adblock`) | **MPL-2.0** | Wrapped via N-API. Keep the crate's license file and attribution; modified source files must remain MPL-2.0. **Do not use the Brave name or lion logo.** |
| **@ghostery/adblocker-electron** (fallback) | **MPL-2.0** | Pure-TS fallback engine. Attribute Ghostery. |
| hash-wasm | MIT | Argon2id implementation. |
| lucide-react | ISC | Icons; check individual icon licenses if modified. |
| adm-zip | MIT | Mod ZIP handling. |
| electron-updater / electron-builder | MIT | Packaging/updates. |
| Filter lists (EasyList, EasyPrivacy, Peter Lowe, uBlock Origin uAssets, URLhaus) | CC BY-SA / GPL / custom | Lists are **downloaded at runtime**, not bundled as source. Preserve their headers/attribution; respect each list's license (e.g., EasyList CC BY-SA 3.0, uBlock Origin lists GPL-3.0, URLhaus CC0/BSD-style). |
| Castlabs ECS / Widevine | Castlabs commercial terms + Google Widevine license | Widevine-enabled binaries are subject to Castlabs' ECS distribution terms; you need a Castlabs account (and EVS subscription for VMP signing). Do not redistribute ECS binaries outside the terms. |

Action items:

- Keep an in-app license page (`feverdream://licenses`) that lists all bundled npm packages and their licenses (generate from `package-lock.json` at build/release time).
- Include `THIRD_PARTY_NOTICES` alongside installers where required.
- Do not strip license headers from MPL/GPL/BSD source.

## 3. Trademarks & branding

- **No Brave trademarks** (name, lion logo, "Brave Shields" branding, "Basic Attention Token"): use only "adblock-rust" as factual attribution ("Shields powered by Brave's open-source adblock-rust engine, MPL-2.0"). Avoid implying endorsement or affiliation.
- **Opera**: "GX-inspired" descriptions are fine as nominative comparison, but do not use Opera GX logos, assets, sounds, or the name as part of a product/mod name. Built-in mod "Neon Rift" is intentionally not named "Opera GX".
- **Google**: do not use Google/Chrome/YouTube/Drive logos as app branding; refer to "Google Drive sync" and "YouTube mini player" only as integration descriptions. Follow Google's API Services User Data Policy and branding guidelines; don't mimic Google sign-in UI in a misleading way.
- **Castlabs**: follow Castlabs' ECS/VMP trademark and attribution requirements; "Widevine" is a Google trademark, use factually ("Widevine DRM support via Castlabs ECS").
- **FeverDream name/domain**: `www.feverdream.dev` / `dl.feverdream.dev`; clear or confirm trademark availability in your jurisdictions before launch.
- **Mozilla**: MPL-2.0 is a license, not a trademark permission; do not imply Mozilla affiliation.

## 4. Codec / patent note

- FeverDream does not bundle proprietary codecs beyond what Electron/Chromium distributions include. H.264/AAC/H.265 availability depends on the Electron build and platform; Widevine-protected playback requires ECS. Some codecs may be covered by patents (e.g., MPEG-LA pools) in certain jurisdictions — you are responsible for assessing patent licensing if you ship distributions relying on them. Proprietary codec bundles are out of scope for v1.

## 5. Widevine / VMP via Castlabs

- Production Widevine playback on commercial streaming services generally requires VMP (Verified Media Path) signing through **Castlabs EVS** (paid account and per-release signing).
- Linux: no VMP offering; document clearly that paid DRM services may refuse playback on Linux.
- VMP-signed builds are subject to Castlabs' agreements; keep credentials/tokens only in CI secrets, never in the repo or app.
- Don't strip, modify or bypass Widevine/ECS components or CDM protections; do not market ad blocking as DRM bypass.

## 6. Google OAuth brand verification requirements

For the OAuth consent screen to be approved for production (and for refresh tokens not to expire after 7 days), Google typically requires:

1. **Verified authorized domain** `feverdream.dev` (via Search Console DNS/TXT verification) and the app homepage on that domain.
2. **Homepage URL** `https://www.feverdream.dev` that:
   - clearly explains what the app does (FeverDream Browser) and its Google integration (optional encrypted Google Drive sync);
   - links prominently to the **Privacy Policy** (`https://www.feverdream.dev/privacy`) — it must be publicly accessible, link from the homepage, and describe how Google user data is accessed, used, stored, shared, retained and deleted.
3. **Privacy Policy requirements** (Google API Services User Data Policy): disclose Google data access, Limited Use compliance statement (our privacy page includes it), no sale of data, no advertising use, no model training, no human reading, revocation/deletion instructions.
4. **Terms of Service** URL (optional but recommended): `https://www.feverdream.dev/terms`.
5. **App logo / name**: consistent "FeverDream Browser" name, logo uploaded to consent screen, no Google trademarks, no misleading "Sign in with Google" mimicry.
6. **Scopes justification**: `openid`, `email`, `profile`, and `https://www.googleapis.com/auth/drive.appdata` (sensitive/restricted scope justification: optional zero-knowledge sync of browser data to the user's own hidden app data folder; app has no backend; data is client-side encrypted; no human access; data deleted on app disconnect/revocation or by user).
7. **Verified app domain** listed under Authorized domains in the OAuth consent screen; domain matches homepage/privacy URLs.
8. **Privacy policy URL also inside the OAuth client / Google Cloud project** configuration.
9. **Demo video** (if requested for restricted-scope review) showing the OAuth consent flow, Drive appDataFolder usage, encryption, disconnect/delete data, and the homepage/privacy policy links.
10. **Delete-data URL** (if using the "delete data" field): a page explaining in-app "Disconnect → delete remote data" and how to revoke at `myaccount.google.com/permissions`; can point to the privacy policy anchor.

Checklist before submitting for verification:

- [ ] Homepage live at `https://www.feverdream.dev` with link to Privacy Policy in footer.
- [ ] Privacy Policy mentions Google Drive sync, Limited Use, data deletion, contact.
- [ ] Search Console domain verification complete for `feverdream.dev`.
- [ ] OAuth consent screen: app name `FeverDream Browser`, support email, logo, domain, privacy/terms URLs, scopes listed.
- [ ] `drive.appdata` justification written (client-side encrypted, no backend, optional).
- [ ] Testing-mode users moved to Production after approval; refresh tokens then last until revoked/6 months inactivity.

## 7. Privacy / data protection

- Public policy at `apps/site/privacy.html`; internal overview at `docs/PRIVACY.md`. Keep them consistent.
- No telemetry or advertising SDKs; any future analytics must be opt-in and disclosed.
- GDPR/CCPA: no sale of personal data; contact channel provided for requests. If you later operate a backend or process EU user data, appoint a representative as needed.

## 8. Export / sanctions & safety

- Comply with export-control and sanctions rules applicable to your distribution channels (GitHub, CDN).
- Security research: publish a vulnerability disclosure policy (`docs/SECURITY.md`) and follow coordinated disclosure.

## 9. Website & content

- Do not copy text, screenshots, or branding from other browsers. Site claims (e.g., "lightweight", "private") should remain accurate and aligned with implemented features and the threat model/audit status ("not yet audited" is disclosed).
- Keep third-party filter list/attribution and OSS license links accessible from `/docs#licenses`.
