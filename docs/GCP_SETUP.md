# Google Cloud, OAuth & Hosting Setup

This guide sets up everything Google-side for FeverDream:

- Project `feverdream-prod` (production) and optionally `feverdream-dev` (testing).
- Drive API + OAuth consent screen + Desktop OAuth client (PKCE, loopback).
- Brand verification for production (and to lift Testing-mode limits).
- Firebase Hosting for `www.feverdream.dev` from `apps/site/dist`.
- GCS bucket + HTTPS LB/CDN for `dl.feverdream.dev`.
- Workload Identity Federation for `release.yml` (no long-lived keys).
- GitHub secrets mapping.

> Console UI labels can shift; the resource names and principles below remain valid. Substitute your own billing account, org and domains. Never commit client secrets or service-account keys.

## 1. Projects & APIs

```bash
gcloud projects create feverdream-prod --name="FeverDream Prod"
gcloud billing projects link feverdream-prod --billing-account=YOUR_BILLING_ACCOUNT
gcloud config set project feverdream-prod

# Enable required APIs
gcloud services enable \
  drive.googleapis.com \
  firebase.googleapis.com \
  firebasehosting.googleapis.com \
  storage.googleapis.com \
  compute.googleapis.com \
  certificatemanager.googleapis.com \
  iamcredentials.googleapis.com \
  cloudresourcemanager.googleapis.com
```

Optional dev project `feverdream-dev` for testing OAuth with allowlisted test users (never share the prod project's secrets).

## 2. OAuth consent screen (Google Auth Platform)

In **Google Cloud Console → APIs & Services → OAuth consent screen** (or Google Auth Platform):

1. **User type:** External. (Internal only works with Google Workspace orgs; consumer users need External.)
2. **App name:** `FeverDream Browser` (must match the homepage branding; no Google trademarks).
3. **User support email:** e.g. `support@feverdream.dev`.
4. **App logo:** FeverDream logo (128×128 PNG). Do not use Google marks.
5. **App domain:** `feverdream.dev`; **Authorized domains:** `feverdream.dev`.
6. **Developer contact:** `dev@feverdream.dev`.
7. **Scopes** — add and justify:
   - `openid`, `email`, `profile` (non-sensitive)
   - `https://www.googleapis.com/auth/drive.appdata` (sensitive/restricted scope — justification: optional zero-knowledge sync of the user's own browser data into the hidden Drive `appDataFolder`; encrypted client-side; no FeverDream backend; no human access; data deleted when user disconnects/revokes).
8. **Homepage URL:** `https://www.feverdream.dev`
9. **Privacy Policy URL:** `https://www.feverdream.dev/privacy` (must be publicly reachable, link from homepage, and contain the Limited Use disclosure + deletion instructions — see `apps/site/privacy.html`).
10. **Terms of Service URL:** `https://www.feverdream.dev/terms`
11. **Authorized domains:** ensure `feverdream.dev` is verified in Google Search Console (Domain property, DNS TXT record) before adding it — Google requires verified ownership of authorized domains.
12. **Publishing status:** start in **Testing** with test users while developing. Submit for **brand verification** before launch.

### Testing vs Production limits

| Status | Limits / behavior |
| --- | --- |
| **Testing** | Max **100 test users** (added manually); **refresh tokens expire after 7 days** (user must re-consent weekly); consent screen shows "unverified app" warning. Fine for development. |
| **Production** (unverified) | Works for any Google user but shows unverified-app warning and is subject to review if using sensitive/restricted scopes; restricted scopes (`drive.appdata`) require verification for production use by external users. |
| **Production + verified** | No unverified warning; refresh tokens persist until revoked or long inactivity; required for public launch with Drive sync. |

Brand verification checklist (also in `docs/legal.md`):

- [ ] `https://www.feverdream.dev` live with a clear description of the app and Google Drive sync.
- [ ] Footer/homepage link to `https://www.feverdream.dev/privacy`; policy describes Google data access, Limited Use, storage/retention/deletion, contact.
- [ ] `feverdream.dev` verified via Search Console (domain property).
- [ ] OAuth consent screen fields complete (name, logo, support email, authorized domain, scopes + justification, links).
- [ ] Demo video (if requested for restricted scope): shows sign-in consent, sync, encryption, disconnect/delete data, homepage/privacy policy.
- [ ] Submit via "Publish app" / "Prepare for verification" in the OAuth consent screen; respond to Google's queries promptly (common asks: clearer privacy policy, data deletion path, demo video).

## 3. Desktop OAuth client

APIs & Services → **Credentials** → Create credentials → **OAuth client ID** → Application type **Desktop app**.

- Name: `FeverDream Desktop`.
- No client secret is shipped or required: the app uses OAuth 2.0 Authorization Code + **PKCE S256** with a **loopback redirect** `http://127.0.0.1:<random-port>/callback` opened in the system browser (`shell.openExternal`). Google's Desktop client type permits loopback redirects with any port.
- Record the Client ID (`<id>.apps.googleusercontent.com`). Configure it in the app build via the desktop app's sync settings/config (see `apps/desktop` sync/OAuth configuration; `GOOGLE_OAUTH_*` constants in `src/shared/defaults.ts`).
- Redirect URI to register if the console asks: `http://127.0.0.1` (loopback, dynamic port). Do not use a web client type for the desktop app.
- Scopes requested at runtime: `openid email profile https://www.googleapis.com/auth/drive.appdata`.

Token handling expectations (see `docs/THREAT_MODEL.md`): access token memory-only; refresh token via Electron `safeStorage`; "Disconnect" revokes at `https://oauth2.googleapis.com/revoke` and optionally deletes hidden Drive files.

## 4. Firebase Hosting for `www.feverdream.dev`

1. Add Firebase to the GCP project: `firebase projects:addfirebase feverdream-prod` or Console → Firebase → Add project (choose existing `feverdream-prod`).
2. Install CLI locally: `npm i -g firebase-tools` (optional; CI uses the action).
3. Repo config is already present:
   - root `firebase.json`: `public: "apps/site/dist"`, `cleanUrls: true`, CSP/security headers.
   - `.firebaserc`: `default: feverdream-prod` (and `dev: feverdream-dev`).
4. Build the site (`npm run build:site`) and optionally preview: `firebase emulators:start --only hosting` or `firebase serve --only hosting -p 5000`.
5. Add custom domain: Firebase Console → Hosting → Add custom domain → `www.feverdream.dev`; add the shown TXT/A records at your DNS provider; wait for SSL provisioning. Add `feverdream.dev` (apex) as a redirect to `https://www.feverdream.dev`.
6. CI deploy (`.github/workflows/site.yml`):
   - Create a service account `firebase-hostinger@feverdream-prod.iam.gserviceaccount.com` with roles **Firebase Hosting Admin** and **Firebase Viewer** (Firebase Hosting Deploy permission).
   - Create a JSON key (or use WIF with the action — the action accepts a service-account JSON) and store its full contents as GitHub secret **`FIREBASE_SERVICE_ACCOUNT`**.
   - On push to `main` touching `apps/site/**` (or manual dispatch), the workflow builds `apps/site/dist` and runs `FirebaseExtended/action-hosting-deploy@v0` with `channelId: live`, `entryPoint: .` (root config). If the secret is empty, it prints a skip notice and succeeds.
   - CLI fallback: `firebase deploy --only hosting --project feverdream-prod`.

CSP for the static site (already in `firebase.json`): `default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; script-src 'self'; connect-src 'self'`. The site has no third-party scripts; inline styles are allowed only for CSS and the small inline SVG gradients (no inline `<script>`).

## 5. GCS bucket + HTTPS LB/CDN for `dl.feverdream.dev`

### Bucket

```bash
gcloud storage buckets create gs://dl.feverdream.dev \
  --location=US --uniform-bucket-level-access --public-access-prevention
# Allow public read via IAM only (objectViewer for allUsers) or via the load balancer's CDN only:
gcloud storage buckets add-iam-policy-binding gs://dl.feverdream.dev \
  --member=allUsers --role=roles/storage.objectViewer
```

- Folder layout: `/releases/<files>`, `/releases/latest/<mirror>` (see `docs/release.md`).
- Recommended CORS (only if needed): allow GET/HEAD from `https://www.feverdream.dev`.
- Cache-Control: CI sets `Cache-Control` on upload; consider a Cloud CDN cache policy with short TTL for `latest*.yml` (e.g., 60s or `no-store`) and long TTL for versioned files.

### HTTPS Load Balancer + Cloud CDN

1. Reserve static IP: `gcloud compute addresses create feverdream-dl-ip --global`.
2. Create a backend bucket with Cloud CDN enabled:
   ```bash
   gcloud compute backend-buckets create feverdream-dl-backend \
     --gcs-bucket-name=dl.feverdream.dev --enable-cdn \
     --cache-mode=CACHE_ALL_STATIC \
     --default-ttl=3600 --max-ttl=86400 --client-ttl=3600
   ```
   (Optionally attach a Cloud CDN cache policy with a bypass for `latest*.yml`.)
3. Create a serverless/managed cert + URL map + target HTTPS proxy + forwarding rule:
   ```bash
   gcloud compute ssl-certificates create feverdream-dl-cert --domains=dl.feverdream.dev --global
   gcloud compute url-maps create feverdream-dl-urlmap --default-backend-bucket=feverdream-dl-backend
   gcloud compute target-https-proxies create feverdream-dl-proxy --url-map=feverdream-dl-urlmap --ssl-certificates=feverdream-dl-cert
   gcloud compute forwarding-rules create feverdream-dl-https --global --target-https-proxy=feverdream-dl-proxy --address=feverdream-dl-ip --ports=443
   ```
   Also add an HTTP→HTTPS redirect (URL map + target-http-proxy + forwarding rule on port 80) and a `gsutil web set`-free 404 handling if desired.
4. DNS: create an `A` record `dl.feverdream.dev` → the static IP (and `AAAA` if IPv6). Wait for the managed cert to become `ACTIVE`.
   - Simpler alternative: a `CNAME` `dl.feverdream.dev` → `c.storage.googleapis.com` gives HTTPS via Google-managed storage cert but no Cloud CDN control; the LB is recommended for CDN + cache policy.

Verify: `curl -I https://dl.feverdream.dev/releases/latest.yml`.

## 6. Workload Identity Federation for `release.yml`

No JSON keys in GitHub. Create a pool/provider and a deployer service account:

```bash
gcloud iam service-accounts create feverdream-release --display-name="FeverDream release CDN deployer"

# Grant object upload on the bucket
gcloud storage buckets add-iam-policy-binding gs://dl.feverdream.dev \
  --member="serviceAccount:feverdream-release@feverdream-prod.iam.gserviceaccount.com" \
  --role=roles/storage.objectAdmin

# Workload Identity Pool + GitHub provider
gcloud iam workload-identity-pools create github --location=global --display-name="GitHub Actions"
gcloud iam workload-identity-pools providers create-oidc github-provider \
  --location=global --workload-identity-pool=github \
  --display-name="GitHub OIDC" \
  --issuer-uri=https://token.actions.githubusercontent.com \
  --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref" \
  --attribute-condition="assertion.repository=='feverdream/feverdream'"

# Allow only that repo (and optionally only tag refs) to impersonate the SA
PROJECT_NUMBER=$(gcloud projects describe feverdream-prod --format='value(projectNumber)')
gcloud iam service-accounts add-iam-policy-binding \
  feverdream-release@feverdream-prod.iam.gserviceaccount.com \
  --role=roles/iam.workloadIdentityUser \
  --member="principalSet://iam.googleapis.com/projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/github/attribute.repository/feverdream/feverdream"

# Save for GitHub secret
gcloud iam workload-identity-pools providers describe github-provider \
  --location=global --workload-identity-pool=github \
  --format='value(name)'
```

- **GitHub secret `GCP_WORKLOAD_IDENTITY_PROVIDER`**: the provider resource name from the last command (`projects/<num>/locations/global/workloadIdentityPools/github/providers/github-provider`).
- **GitHub secret `GCP_SERVICE_ACCOUNT`**: `feverdream-release@feverdream-prod.iam.gserviceaccount.com`.
- Tighten `attribute-condition` to `attribute.ref.startsWith('refs/tags/')` if desired; the workflow only runs on tag push.
- If the secret is absent, `publish-cdn` prints a skip notice and succeeds.

## 7. GitHub secrets summary

| Name | Used by | Value |
| --- | --- | --- |
| `FIREBASE_SERVICE_ACCOUNT` | `site.yml` | Service account JSON for Firebase Hosting deploy |
| `GCP_WORKLOAD_IDENTITY_PROVIDER` | `release.yml` | WIF provider resource name |
| `GCP_SERVICE_ACCOUNT` | `release.yml` | `feverdream-release@feverdream-prod.iam.gserviceaccount.com` |
| `FEVERDREAM_USE_ECS` | `build.yml`, `release.yml` | `1` to package with Castlabs ECS |
| `FEVERDREAM_REQUIRE_ECS` | `release.yml` | `1` to fail if ECS unavailable |
| `ECS_VERSION`, `ECS_TAG` | build/release | Optional ECS override |
| `MAC_CSC_LINK`, `MAC_CSC_KEY_PASSWORD` | build/release | macOS Developer ID cert |
| `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` | build/release | macOS notarization |
| `WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD` | build/release | Windows Authenticode cert |
| (EVS secrets when automated) | release | Castlabs EVS/VMP signing credentials |

## 8. Verification checklist

- [ ] `https://www.feverdream.dev` serves the site with CSP headers and a valid certificate; `/privacy`, `/terms`, `/security`, `/docs` resolve with clean URLs; `/mods/gallery.json` returns JSON.
- [ ] `https://dl.feverdream.dev/releases/latest-mac.yml` returns the manifest after the first tag release.
- [ ] OAuth consent screen shows `FeverDream Browser`, logo, homepage and privacy link, and lists only the four scopes.
- [ ] Connecting sync from a test build opens the system browser, returns to `http://127.0.0.1:<port>/callback`, and Drive `appDataFolder` receives `feverdream.vault.meta.json` + encrypted device bundles only.
- [ ] Disconnect revokes the token and optionally deletes hidden Drive files.
- [ ] Brand verification approved; app published to Production (refresh tokens no longer 7-day expiring).
