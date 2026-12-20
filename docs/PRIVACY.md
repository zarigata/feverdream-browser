# Privacy Overview

FeverDream is local-first. **There is no FeverDream backend, no account, no telemetry, no analytics and no crash-upload service.** This document lists exactly what can leave your device and why. The user-facing policy is at [www.feverdream.dev/privacy](https://www.feverdream.dev/privacy) (source: `apps/site/privacy.html`).

## What never leaves your device

- Browsing history, bookmarks, open tabs, tab groups, downloads metadata.
- Password vault contents, master password, recovery code, vault key (VEK), KEK, auth proof.
- Settings, themes, mods you installed, local filter list cache.
- Cookies and site storage (except as sent to the sites you visit as a normal browser does).
- Your IP address is not sent to FeverDream — we operate no server that receives it beyond standard CDN edge logs for downloads/site (see below).

## What does leave your device

| Destination | Data sent | When | Notes |
| --- | --- | --- | --- |
| **Websites you visit** | Normal browser traffic (IP, User-Agent, headers, cookies, form data) | Always when browsing | Mitigations: Shields (tracker/ad blocking), HTTPS-first, DoH, third-party cookie blocking (default on), referrer trimming, Do Not Track header, optional fingerprint noise |
| **Filter list hosts** — `easylist.to`, `pgl.yoyo.org`, raw.githubusercontent.com (uBlock Origin `uAssets`), malware-filter.gitlab.io | HTTPS GET of the list file; ETag/If-Modified-Since for updates; your IP as seen by the host | Default lists update in background | No identifiers beyond a normal HTTP request. Lists are cached locally; SHA-256 pins verified where provided |
| **DoH resolver** (default `https://cloudflare-dns.com/dns-query`) | DNS queries for hostnames you resolve | When DoH enabled (default) | Configurable in Settings; you may choose another resolver or disable DoH |
| **`dl.feverdream.dev`** | Update check/download request: current app version, OS, architecture, channel; standard HTTP metadata | Periodic auto-update checks | Needed to deliver signed updates. No user ID or machine ID |
| **`www.feverdream.dev/mods/gallery.json`** | Plain HTTPS GET | When opening the mods gallery | Static file; no query parameters or identifiers |
| **Google OAuth / Drive API** (only if you connect sync) | See below | Only when sync is enabled | Direct device ↔ Google; no FeverDream relay |
| **Have I Been Pwned** (future, opt-in, disabled in v1) | First 5 hex chars of SHA-1(password) | Only if the user explicitly enables breach checks | k-anonymity; off by default and not implemented in v1 |

## Google Drive sync (optional, zero-knowledge)

When you connect sync, FeverDream requests `openid`, `email`, `profile` and `https://www.googleapis.com/auth/drive.appdata`.

- **What Google sees:** your account email (shown in-app), OAuth client ID, access/refresh token metadata, and the files FeverDream uploads to the hidden `appDataFolder` — `feverdream.vault.meta.json` (vault id, salt, KDF params, wrapped VEK, recovery slot) and `feverdream.devices/<deviceId>.fdbundle` (encrypted collections, tombstones, version vectors).
- **What Google cannot see:** passwords, bookmarks, history, settings, open tabs or mods in readable form. Everything in bundles is AES-256-GCM ciphertext under keys derived from your master password (or recovery code); the master password never leaves your device.
- **No backend:** OAuth token exchange happens between your device and Google. FeverDream does not operate a sync server, does not receive your tokens, and has no way to read your Drive app data.
- **Limited Use:** use of Google user data is limited to providing the sync feature, in accordance with the Google API Services User Data Policy, including Limited Use requirements.
- **Disconnect/revoke:** “Disconnect” revokes the token and can delete FeverDream's hidden Drive files. You can also revoke at `myaccount.google.com/permissions` or remove hidden app data in Drive settings. Note Google may delete `appDataFolder` data when you revoke access; keep an encrypted backup if you rely on sync.
- **Testing-mode caveat (operator note):** while the OAuth consent screen is in “Testing”, refresh tokens expire after 7 days and only listed test users can connect. This is a Google Cloud project configuration, not a change in what data leaves the device.

## Google Cloud / website logs

- `www.feverdream.dev` is static on Firebase Hosting (Google Cloud); `dl.feverdream.dev` is a GCS bucket behind Cloud CDN. Standard edge/CDN access logs (IP, user agent, URL, timestamp, status) are processed by Google for delivery, security and abuse prevention.
- No analytics scripts, cookies, fonts, tag managers or third-party embeds are loaded by the site. CSP restricts scripts to `'self'`.
- We do not sell or share access logs. Retention is governed by the configured Cloud Logging/CDN log retention and Google Cloud terms.

## Private windows

Private windows use a non-persistent session: history, cookies, cache and site storage are discarded on close; the sound engine is muted by default.

## Controls

- Settings → Privacy: filter lists, HTTPS-first, DoH provider/off, third-party cookie blocking, referrer trimming, fingerprint noise, DNT, permission prompts.
- Settings → Sync: connect/disconnect, choose collections (history/open tabs are opt-in), delete remote app data.
- Settings → Cleaner: clear cache/cookies/history/site data on exit or on demand; whitelist sites.
- Uninstall / delete profile directory: removes local data (back up the vault first).

## Changes

If a future feature adds any network destination (e.g., breach checks, optional crash reports), it will be opt-in, documented here and in the privacy policy, and off by default.
